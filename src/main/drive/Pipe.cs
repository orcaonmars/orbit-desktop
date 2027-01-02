using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

// The helper's side of the pipe in docs/DRIVE.md. Only a session uses it. Every record is checked in full before anything acts on it,
// and one that isn't written exactly as Pagoda writes it ends the helper.
internal static partial class Drive {
    internal sealed class Request {
        internal string Type, Text = "", Minimum = "";
        internal int Session, Seq, Frame, Step, Edge, Kilopixels;
    }
    const string Number = @"([1-9]\d{0,9})";
    static readonly Regex Envelope = new Regex(@"^\{""v"":2,""session"":" + Number + @",""seq"":" + Number + @",""type"":""([a-z]{1,10})""(.*)\}\z", RegexOptions.CultureInvariant);
    static readonly Regex ReadFields = new Regex(@"^,""picture"":""(none|overview|window)"",""edge"":(0|[1-9]\d{0,3}),""kilopixels"":(0|[1-9]\d{0,3})\z");
    static readonly Regex AgainFields = new Regex(@"^,""frame"":" + Number + @"\z");
    static readonly Regex PointFields = new Regex(@"^,""frame"":" + Number + @",""marks"":""([a-z0-9: ]{1,60})""\z");
    static readonly Regex StepFields = new Regex(@"^,""frame"":" + Number + @",""step"":" + Number + @",""line"":""((?:[^""\\]|\\""){1,1110})"",""minimum"":""(run|count|key)""\z");
    static int Whole(string text) {
        int value;
        Require(Int32.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out value));
        return value;
    }
    internal static Request Parse(string line) {
        var match = Envelope.Match(line);
        Require(match.Success);
        var request = new Request { Session = Whole(match.Groups[1].Value), Seq = Whole(match.Groups[2].Value), Type = match.Groups[3].Value };
        string rest = match.Groups[4].Value;
        Match fields;
        switch (request.Type) {
            case "start": case "stop": case "look": case "pause": case "resume":
                Require(rest == "");
                return request;
            case "read":
                Require((fields = ReadFields.Match(rest)).Success);
                request.Text = fields.Groups[1].Value;
                request.Edge = Whole(fields.Groups[2].Value);
                request.Kilopixels = Whole(fields.Groups[3].Value);
                if (request.Text == "window") CheckPictureSize(request.Edge, request.Kilopixels);
                else Require(request.Edge == 0 && request.Kilopixels == 0);
                return request;
            case "again":
                Require((fields = AgainFields.Match(rest)).Success);
                break;
            case "point":
                Require((fields = PointFields.Match(rest)).Success);
                request.Text = fields.Groups[2].Value;
                break;
            case "step":
                Require((fields = StepFields.Match(rest)).Success);
                request.Step = Whole(fields.Groups[2].Value);
                request.Text = fields.Groups[3].Value.Replace("\\\"", "\"");
                request.Minimum = fields.Groups[4].Value;
                break;
            default: throw new InvalidOperationException();
        }
        request.Frame = Whole(fields.Groups[1].Value);
        return request;
    }
    // Room for the longest text to type and the fields around it.
    const int MaxRecord = 1400;
    /// One line of plain ASCII without its line feed, or null at the end of the pipe.
    internal static string ReadRecord(Stream input) {
        var line = new StringBuilder();
        for (;;) {
            int next = input.ReadByte();
            if (next == 10) return line.ToString();
            if (next < 0) { Require(line.Length == 0); return null; }
            Require(next >= 32 && next < 127 && line.Length < MaxRecord);
            line.Append((char)next);
        }
    }

    // What this session has seen. Requests are counted as they arrive, also the ones that a pause drops.
    static Stream input, output;
    static int session, received, sent, frameId, stepId;
    internal static Request Next(Stream from) {
        string line = ReadRecord(from);
        if (line == null) return null;
        var request = Parse(line);
        Require(request.Seq == received + 1 && (request.Type == "start") == (received == 0) && (received == 0 || request.Session == session));
        received++;
        session = request.Session;
        return request;
    }
    /// Starts the session. Nothing is shown, read or listened to before this.
    static void Begin() {
        input = new BufferedStream(Console.OpenStandardInput());
        output = Console.OpenStandardOutput();
        Require(Next(input) != null);
    }

    /// A string as JSON.stringify writes it, so that Pagoda can compare the whole header.
    internal static string Quote(string text) {
        var result = new StringBuilder("\"");
        foreach (char c in text) {
            Require(c >= 32);
            if (c == '"' || c == '\\') result.Append('\\');
            result.Append(c);
        }
        return result.Append('"').ToString();
    }
    static string Flag(bool value) { return value ? "true" : "false"; }
    static readonly object Sending = new object();
    static void Send(string type, string fields = "", byte[] body = null, bool active = true) {
        lock (Sending) {
            // A cancelled observation must not be sent after the pause notice.
            if (active) Require(!paused);
            var header = new UTF8Encoding(false).GetBytes("{\"v\":2,\"session\":" + session + ",\"seq\":" + (++sent) + ",\"type\":\"" + type + "\"" + fields + "}\n");
            Require(header.Length <= 128 * 1024 && (body == null || body.Length <= MaxPicture));
            output.Write(header, 0, header.Length);
            if (body != null) output.Write(body, 0, body.Length);
            output.Flush();
        }
    }
    static void SendResult(bool applied, long reviewMs, long actionMs) {
        Send("result", ",\"frame\":" + frameId + ",\"step\":" + stepId + ",\"status\":\"" + (applied ? "applied" : "stale")
            + "\",\"reviewMs\":" + reviewMs + ",\"actionMs\":" + actionMs);
    }
    // Bind widened permission to this frame's original observation. A later Inspect cannot upgrade a picture.
    static bool ordinaryFrame;
    internal static bool OrdinaryProof(List<Target> items, Rectangle area, Rectangle[] displays, bool controlsOnly) {
        var scanned = items as ScannedTargets;
        if (!controlsOnly || scanned == null || !scanned.Complete || scanned.Count == 0 || displays == null) return false;
        foreach (var item in scanned) {
            var box = new Rectangle(item.x, item.y, item.width, item.height);
            // Inside() may clip a wire box. No widened permission for a clipped target or a gap between monitors.
            if (box.Width <= 0 || box.Height <= 0 || !area.Contains(box)
                || !Array.Exists(displays, delegate(Rectangle display) { return display.Contains(box); })) return false;
        }
        return true;
    }
    static void SendFrame(List<Target> items, Rectangle area, Size size, byte[] png, bool auto) {
        ordinaryFrame = fullMode && OrdinaryProof(items, area, layout, png == null);
        Send("frame", FrameFields(frameId + 1, items, area, size, png == null ? 0 : png.Length, auto, ordinaryFrame), png);
        frameId++;
    }
    internal static string FrameFields(int id, List<Target> items, Rectangle area, Size size, int bytes, bool auto, bool complete = false) {
        Require(!complete || bytes == 0);
        var text = new StringBuilder(",\"frame\":" + id + ",\"width\":" + size.Width + ",\"height\":" + size.Height
            + ",\"encoding\":\"" + (bytes == 0 ? "none" : "png") + "\",\"bytes\":" + bytes
            + ",\"place\":{\"x\":" + area.X + ",\"y\":" + area.Y + ",\"w\":" + area.Width + ",\"h\":" + area.Height + "},\"auto\":" + Flag(auto) + (complete ? ",\"complete\":true" : "") + ",\"controls\":[");
        for (int i = 0; i < items.Count; i++) {
            var t = items[i];
            var box = Inside(new Rectangle(t.x, t.y, t.width, t.height), area, size);
            text.Append(i == 0 ? "{" : ",{").Append("\"id\":" + (i + 1) + ",\"kind\":" + Quote(t.kind) + ",\"label\":" + Quote(ObservationCaption(t))
                + ",\"x\":" + box.X + ",\"y\":" + box.Y + ",\"w\":" + box.Width + ",\"h\":" + box.Height + ",\"focused\":" + Flag(t.focused)
                // The name is cut at 100 characters, so what the whole of it means is decided here.
                + ",\"guarded\":" + Flag(t.guarded || OnFloor(t)) + ",\"hidden\":" + Flag(t.withheld || t.instruction) + "}");
        }
        return text.Append(']').ToString();
    }
    /// A place on the desktop in pixels of the frame, cut at its edges and never empty.
    internal static Rectangle Inside(Rectangle box, Rectangle area, Size size) {
        double x = (double)size.Width / area.Width, y = (double)size.Height / area.Height;
        int left = Math.Max(0, Math.Min(size.Width - 1, (int)Math.Floor((box.Left - area.Left) * x)));
        int top = Math.Max(0, Math.Min(size.Height - 1, (int)Math.Floor((box.Top - area.Top) * y)));
        int right = Math.Max(left + 1, Math.Min(size.Width, (int)Math.Ceiling((box.Right - area.Left) * x)));
        int bottom = Math.Max(top + 1, Math.Min(size.Height, (int)Math.Ceiling((box.Bottom - area.Top) * y)));
        return Rectangle.FromLTRB(left, top, right, bottom);
    }
}
