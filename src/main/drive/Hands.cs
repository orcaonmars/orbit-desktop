using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

internal static partial class Drive {
    // The message pump owns the two hooks. No input text or pointer coordinates
    // are kept. Only our own tagged injected events are exempt from takeover.
    delegate IntPtr Hook(int code, IntPtr message, IntPtr data);
    [DllImport("user32")] static extern IntPtr SetWindowsHookEx(int id, Hook callback, IntPtr module, uint thread);
    [DllImport("user32")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
    [DllImport("user32")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("kernel32")] static extern IntPtr GetModuleHandle(string name);
    [DllImport("user32")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32")] static extern uint SendInput(uint count, Input[] input, int size);
    [DllImport("user32")] static extern bool GetCursorPos(out Point point);
    [StructLayout(LayoutKind.Explicit, Size = 40)]
    struct Input {
        [FieldOffset(0)] public uint type;
        [FieldOffset(8)] public int x;
        [FieldOffset(12)] public int y;
        [FieldOffset(16)] public int wheel;
        [FieldOffset(20)] public uint mouseFlags;
        [FieldOffset(32)] public IntPtr mouseTag;
        [FieldOffset(8)] public ushort key;
        [FieldOffset(10)] public ushort scan;
        [FieldOffset(12)] public uint keyFlags;
        [FieldOffset(24)] public IntPtr keyTag;
    }
    static readonly IntPtr Tag = new IntPtr(BitConverter.ToInt64(Guid.NewGuid().ToByteArray(), 0));
    static readonly ManualResetEventSlim Answer = new ManualResetEventSlim();
    static readonly Hook Mouse = MouseHook, Keyboard = KeyHook;
    static IntPtr mouseHook, keyHook;
    static volatile bool paused, reviewing, confirming, approved;
    static bool escHeld;
    static readonly Stopwatch Clock = Stopwatch.StartNew();
    static long lastEscape = -2000;
    static void Listen() {
        IntPtr module = GetModuleHandle(null);
        mouseHook = SetWindowsHookEx(14, Mouse, module, 0);
        keyHook = SetWindowsHookEx(13, Keyboard, module, 0);
        Require(mouseHook != IntPtr.Zero && keyHook != IntPtr.Zero);
    }
    static void StopListening() {
        if (mouseHook != IntPtr.Zero) UnhookWindowsHookEx(mouseHook);
        if (keyHook != IntPtr.Zero) UnhookWindowsHookEx(keyHook);
    }
    static IntPtr MouseHook(int code, IntPtr message, IntPtr data) {
        if (code >= 0 && ((Marshal.ReadInt32(data, 12) & 1) == 0 || Marshal.ReadIntPtr(data, 24) != Tag))
            Interrupt(false);
        return CallNextHookEx(IntPtr.Zero, code, message, data);
    }
    static IntPtr KeyHook(int code, IntPtr message, IntPtr data) {
        if (code >= 0) {
            bool injected = (Marshal.ReadInt32(data, 8) & 16) != 0;
            if (!injected || Marshal.ReadIntPtr(data, 16) != Tag) {
                int vk = Marshal.ReadInt32(data);
                bool up = (Marshal.ReadInt32(data, 8) & 128) != 0;
                if (ApprovalKey(vk, up, injected)) return new IntPtr(1);
                bool escape = vk == 27 && !up && !escHeld;
                if (vk == 27) escHeld = !up;
                Interrupt(escape);
            }
        }
        return CallNextHookEx(IntPtr.Zero, code, message, data);
    }
    // F8 is a dedicated local confirmation only while the exact step is visible.
    // The step stays suspended until release. Any intervening input invalidates it.
    static bool ApprovalKey(int vk, bool up, bool injected) {
        if (vk != 119 || !reviewing || paused || injected) return false;
        if (!up) confirming = true;
        else if (confirming) {
            confirming = reviewing = false;
            approved = true;
            Answer.Set();
        } else return false;
        return true;
    }
    static bool DoubleEscape(bool escape, long now) {
        if (!escape) return false;
        bool stop = now - lastEscape <= 800;
        lastEscape = now;
        return stop;
    }
    static void Interrupt(bool escape) {
        if (DoubleEscape(escape, Clock.ElapsedMilliseconds)) {
            Environment.Exit(0);
            return;
        }
        if (paused) return;
        CancelApproval();
        foreach (var frame in guideFrames) frame.Close();
        guideFrames.Clear();
        ClearGuideVoice();
        ThreadPool.QueueUserWorkItem(delegate {
            Show(T("Paused"));
            Send("paused", "", null, false);
        });
    }
    // Hook callbacks run on the indicator thread. Never wait on the worker or a pipe here.
    static void CancelApproval() {
        paused = true;
        reviewing = confirming = approved = false;
        Answer.Set();
    }
    static void Resume() {
        Require(paused && !preview && window != IntPtr.Zero);
        snapshot = shape = null;
        identified = false;
        indicator.Invoke((Action)delegate {
            Answer.Reset();
            reviewing = confirming = approved = false;
            Require(GetForegroundWindow() == window);
            paused = false;
        });
        try {
            Ready();
            Show(T("Screen on"));
            Require(!paused);
            Send("resumed");
        } catch {
            // The owner moved the mouse or pressed a key meanwhile. That pause has its own notice.
            if (!paused) throw;
        }
    }
    static void Show(string text) {
        indicator.Invoke((Action)delegate {
            indicator.Status.Text = "Pagoda Drive   /   " + (fullMode ? T("Full auto") + "   /   " : "") + (paused ? T("Paused") : text);
            indicator.Refresh();
        });
    }
    static void Ready() {
        Require(!paused && !reviewing && !confirming && keyHook != IntPtr.Zero && mouseHook != IntPtr.Zero);
        CheckWindow();
        foreach (int key in new [] { 1, 2, 4, 5, 6, 16, 17, 18, 91, 92, 119 })
            Require(GetAsyncKeyState(key) >= 0);
    }
    // A step that can be undone runs by itself after this many seconds. F8 runs it at once. The mouse, any other key or Stop cancels it.
    const int CountdownSeconds = 4;
    static void Countdown(string text) {
        Answer.Reset();
        approved = false;
        Ready();
        Require(GetAsyncKeyState(119) >= 0 && !paused);
        reviewing = true;
        for (int left = CountdownSeconds; left > 0; left--) {
            Show(T("Runs in {0} s", left) + "   /   " + T("F8 runs it now, moving cancels") + "\n" + app + " - " + text);
            if (Answer.Wait(1000)) break;
        }
        // The hook thread owns these flags. F8 that is still held counts once it is released.
        bool held = false;
        indicator.Invoke((Action)delegate {
            held = confirming;
            if (!held) reviewing = false;
        });
        if (held) Require(Answer.Wait(20000) && approved);
        Require(!paused);
        approved = false;
        Answer.Reset();
        Show(T("Screen on"));
    }
    static void Consent(int level, string text) {
        Require(level >= Run && level <= Key);
        if (level == Key) Review(text);
        else if (level == Count) Countdown(text);
    }
    static void Review(string text) {
        Answer.Reset();
        approved = false;
        Ready();
        Show(T("Screen on") + "   /   " + T("Press F8 to approve once") + "\n" + app + " - " + text);
        Require(GetAsyncKeyState(119) >= 0 && !paused);
        reviewing = true;
        Require(Answer.Wait(20000) && approved && !paused);
        approved = false;
        Answer.Reset();
        Show(T("Screen on"));
    }

    static readonly Dictionary<string, ushort> Navigation = new Dictionary<string, ushort> {
        {"Left",37}, {"Right",39}, {"Up",38}, {"Down",40}, {"Home",36}, {"End",35},
        {"PageUp",33}, {"PageDown",34}, {"Tab",9}, {"Enter",13}
    };
    static AutomationElement Hit(Target t, bool focus) {
        var e = focus ? AutomationElement.FocusedElement
            : Owner(AutomationElement.FromPoint(new System.Windows.Point(t.Center.X, t.Center.Y)), t.identity);
        Require(e != null && e.Current.ProcessId == pid && !e.Current.IsPassword && e.Current.IsEnabled
            && !e.Current.IsOffscreen && String.Join(",", e.GetRuntimeId()) == t.identity);
        Require(e.Current.ControlType.ProgrammaticName == t.type && Label(e.Current.Name) == t.label);
        if (focus) Require(Editor(t));
        else {
            var bounds = e.Current.BoundingRectangle;
            Require(!bounds.IsEmpty && (int)bounds.X == t.x && (int)bounds.Y == t.y
                && (int)bounds.Width == t.width && (int)bounds.Height == t.height);
        }
        return e;
    }
    static void Inject(Target t, bool focus, params Input[] events) {
        Require(!paused);
        Hit(t, focus);
        Ready();
        Require(!paused && GetForegroundWindow() == window
            && SendInput((uint)events.Length, events, 40) == events.Length);
    }
    static void KeyPair(Target t, ushort key, ushort scan, uint flags) {
        var down = new Input { type = 1, key = key, scan = scan, keyFlags = flags, keyTag = Tag };
        var up = down;
        up.keyFlags |= 2;
        Inject(t, true, down, up);
    }
    // Choose the center of the exact integer bin for this physical pixel.
    // Reject gaps, unsupported ranges and points that would not round-trip.
    static int Normalize(int pixel, int origin, int span) {
        long offset = (long)pixel - origin;
        Require(span > 0 && span <= 65536 && offset >= 0 && offset < span);
        long first = (offset * 65536 + span - 1) / span;
        long last = ((offset + 1) * 65536 + span - 1) / span - 1;
        long value = (first + last) / 2;
        Require(value >= 0 && value <= 65535 && value * span / 65536 == offset);
        return (int)value;
    }
    static Input PointerMove(Point p, Rectangle desktop, Rectangle[] displays) {
        Require(desktop.Contains(p) && OnDisplay(p, displays));
        return new Input { mouseFlags = 0xC001, mouseTag = Tag,
            x = Normalize(p.X, desktop.Left, desktop.Width),
            y = Normalize(p.Y, desktop.Top, desktop.Height) };
    }
    /// False when hovering changed the window. Nothing is pressed then.
    static bool Pointer(Target t, int ticks) {
        var p = t.Center;
        var move = PointerMove(p, SystemInformation.VirtualScreen, layout);
        Inject(t, false, move);
        Point now;
        Require(GetCursorPos(out now) && now == p);
        if (Fingerprint(Inspect()) != snapshot) return false;
        if (ticks != 0) Inject(t, false, new Input { mouseFlags = 0x800, wheel = ticks * 120, mouseTag = Tag });
        else Inject(t, false, new Input { mouseFlags = 2, mouseTag = Tag }, new Input { mouseFlags = 4, mouseTag = Tag });
        return true;
    }
    internal static int SemanticId(string line) {
        var match = Regex.Match(line, @"^ask click ([1-9]\d{0,2})\z");
        Require(match.Success);
        int id = Int32.Parse(match.Groups[1].Value);
        Require(id <= MaxItems);
        return id;
    }
    internal static bool SemanticTarget(Target target) {
        return (target.kind == "button" || target.kind == "tab") && Automatic("click", target)
            && !Risky.IsMatch(target.label)
            && !Regex.IsMatch(target.label, "password|secret|credential|token|passcode", RegexOptions.IgnoreCase);
    }
    static object SemanticPattern(Target target, AutomationElement element) {
        object pattern;
        var kind = target.kind == "tab" ? SelectionItemPattern.Pattern : InvokePattern.Pattern;
        Require(element.TryGetCurrentPattern(kind, out pattern));
        Require(pattern is InvokePattern || pattern is SelectionItemPattern);
        return pattern;
    }
    static void ExecuteSemantic(string line) {
        Require(semanticOnly && !preview && !guideOnly && snapshot != null && !paused);
        int id = SemanticId(line);
        var items = Inspect();
        Require(id <= items.Count && Fingerprint(items) == snapshot);
        var item = items[id - 1];
        Require(SemanticTarget(item));
        SemanticPattern(item, Hit(item, false));
        long reviewed = Clock.ElapsedMilliseconds;
        Review(T("Use {0} {1} without moving the pointer", item.kind, item.label));
        long action = Clock.ElapsedMilliseconds;
        Require(Fingerprint(Inspect()) == snapshot);
        var pattern = SemanticPattern(item, Hit(item, false));
        Ready();
        Require(!paused && GetForegroundWindow() == window);
        if (pattern is InvokePattern) ((InvokePattern)pattern).Invoke();
        else ((SelectionItemPattern)pattern).Select();
        snapshot = null;
        Require(!paused);
        SendResult(true, action - reviewed, Clock.ElapsedMilliseconds - action);
    }
    // A local reviewer can raise a view step to a countdown, so all three levels are valid here too.
    internal static Match ViewLine(string line) { return Regex.Match(line, @"^(ask|count|auto) view ([a-z-]{1,20})\z"); }
    internal static Match ChordLine(string line) { return Regex.Match(line, @"^(ask|count|auto) keys ([A-Za-z0-9+]{1,24})\z"); }
    internal static string StepLine(Request request) {
        return (request.Minimum == "run" ? "auto " : request.Minimum == "count" ? "count " : "ask ") + request.Text;
    }
    // The prompt is small: a long text by its start, its end and its length.
    internal static string ShortText(string arg) {
        return arg.Length <= 122 ? arg : arg.Substring(0, 71) + " ... " + arg.Substring(arg.Length - 31) + " (" + (arg.Length - 2) + ")";
    }
    static void Execute(string line) {
        Require(!semanticOnly && !preview && !guideOnly && snapshot != null && !paused && line.Length <= 1110);
        var view = ViewLine(line);
        if (view.Success) { ExecuteView(AppMinimum(view.Groups[1].Value), view.Groups[2].Value); return; }
        var chord = ChordLine(line);
        if (chord.Success) {
            var keys = Chord(chord.Groups[2].Value);
            Require(keys != null);
            AppMinimum(chord.Groups[1].Value);
            // F8 whatever the other side asked for.
            PressKeys(Key, keys, chord.Groups[2].Value.Replace("+", " + "));
            return;
        }
        var m = Regex.Match(line, @"^(ask|count|auto) (click|type|press|scroll|wait) ([1-9]\d{0,3})(?: (.+))?\z");
        Require(m.Success);
        int asked = AppMinimum(m.Groups[1].Value);
        string op = m.Groups[2].Value, arg = m.Groups[4].Value;
        int id = Int32.Parse(m.Groups[3].Value);
        var items = Inspect();
        if (Fingerprint(items) != snapshot) { Changed(); return; }
        long reviewMs = 0, actionAt;
        if (op == "wait") {
            Require(id >= 100 && id <= 3000 && arg == "");
            long began = Clock.ElapsedMilliseconds;
            Consent(asked, T("Wait {0} ms", id));
            reviewMs = Clock.ElapsedMilliseconds - began;
            actionAt = Clock.ElapsedMilliseconds;
            if (Fingerprint(Inspect()) != snapshot) { Changed(); return; }
            Ready();
            Require(!Answer.Wait(id) && !paused);
        } else {
            Require(id <= items.Count);
            var item = items[id - 1];
            bool editor = Editor(item) && item.focused;
            Require((op == "click" && arg == "") || (op == "scroll" && Regex.IsMatch(arg, @"^-?[1-5]\z")) || (editor && (
                (op == "type" && Regex.IsMatch(arg, "^\"[a-zA-Z0-9 .,:;%?!'()-]{1,1000}\"\\z"))
                || (op == "press" && Navigation.ContainsKey(arg)))));
            long began = Clock.ElapsedMilliseconds;
            Consent(fullMode ? FullTargetMinimum(asked, op, item, arg, items, !pictured && items.VerifiedProgram && VerifiedLocalProgram(), items.Complete, ordinaryFrame) : BasicTargetMinimum(asked, op, item, arg), op + " #" + id + " " + item.kind + " " + item.label + " " + ShortText(arg));
            reviewMs = Clock.ElapsedMilliseconds - began;
            actionAt = Clock.ElapsedMilliseconds;
            if (Fingerprint(Inspect()) != snapshot) { Changed(); return; }
            if (op == "type") {
                TypeText(item, arg.Substring(1, arg.Length - 2));
            } else if (op == "press") KeyPair(item, Navigation[arg], 0, 1);
            else if (op == "click" && ActNatively(item)) { }
            else if (!Pointer(item, op == "scroll" ? Int32.Parse(arg) : 0)) { Changed(); return; }
        }
        shape = Shape(items);
        snapshot = null;
        Require(!paused);
        SendResult(true, reviewMs, Clock.ElapsedMilliseconds - actionAt);
    }
    static void ExecuteView(int asked, string name) {
        PressKeys(asked, ViewKeys(name, exe), name.Replace('-', ' '), true);
    }
    static void PressKeys(int asked, ushort[] keys, string name, bool view = false) {
        var items = Inspect();
        if (Fingerprint(items) != snapshot) { Changed(); return; }
        if (fullMode && view) asked = FullViewMinimum(asked, items, items.Complete, ordinaryFrame);
        long began = Clock.ElapsedMilliseconds;
        Consent(asked, name);
        long action = Clock.ElapsedMilliseconds;
        if (Fingerprint(Inspect()) != snapshot) { Changed(); return; }
        PressView(keys);
        snapshot = shape = null;
        Require(!paused);
        SendResult(true, action - began, Clock.ElapsedMilliseconds - action);
    }
    // The window no longer matches the reading, so nothing was sent. Pagoda reads it again and plans from that.
    static void Changed() {
        snapshot = shape = null;
        SendResult(false, 0, 0);
    }
    // The controls of the step that just ran, whichever of them has focus now.
    static string shape;
    internal static string Shape(List<Target> items) {
        var focused = new List<Target>();
        foreach (var item in items) if (item.focused) { focused.Add(item); item.focused = false; }
        string result = Fingerprint(items);
        foreach (var item in focused) item.focused = true;
        return result;
    }
    // Before the next line of a batch: is this still the window the lines were planned for?
    static void Again() {
        Require(!semanticOnly && !preview && !guideOnly && shape != null && snapshot == null && !paused);
        var items = Inspect();
        bool same = Shape(items) == shape;
        shape = null;
        int focus = 0;
        if (same) {
            snapshot = Fingerprint(items);
            for (int i = 0; i < items.Count; i++) if (items[i].focused) focus = i + 1;
        }
        Send("same", ",\"frame\":" + frameId + ",\"same\":" + Flag(same) + ",\"focus\":" + focus);
    }
}
