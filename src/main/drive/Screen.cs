using System;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

internal sealed class Indicator : Form {
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var p = base.CreateParams; p.ExStyle |= 0x08080020; return p; }
    }
    internal readonly Label Status = new Label {
        Text = "Pagoda Drive   /   " + Drive.T("Screen on"), Dock = DockStyle.Fill,
        TextAlign = ContentAlignment.MiddleCenter, UseMnemonic = false
    };
    internal Indicator() {
        TopMost = true;
        ShowInTaskbar = false;
        FormBorderStyle = FormBorderStyle.None;
        Opacity = 0.98;
        BackColor = Color.DarkSlateGray;
        ForeColor = Color.White;
        StartPosition = FormStartPosition.Manual;
        // Below the pill, which sits at the top centre and reaches this far on a narrow screen.
        Bounds = new Rectangle(Screen.PrimaryScreen.WorkingArea.Right - 430, 56, 420, 92);
        Controls.Add(Status);
    }
}

// A hollow, mouse-transparent frame. The caption is fixed local copy, not UI or model text.
internal sealed class GuideFrame : Form {
    readonly Rectangle target, caption;
    readonly string shape, mark;
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var p = base.CreateParams; p.ExStyle |= 0x08080020; return p; }
    }
    internal GuideFrame(Rectangle box, Rectangle tip, string shape, string mark) {
        this.shape = shape;
        this.mark = mark;
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.Manual;
        TopMost = true;
        ShowInTaskbar = false;
        FormBorderStyle = FormBorderStyle.None;
        BackColor = TransparencyKey = Color.Magenta;
        Bounds = Rectangle.Union(box, tip);
        box.Offset(-Left, -Top);
        tip.Offset(-Left, -Top);
        target = box;
        caption = tip;
    }
    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        using (var pen = new Pen(Color.FromArgb(255, 191, 64), 3)) {
            var border = new Rectangle(target.X + 1, target.Y + 1, target.Width - 3, target.Height - 3);
            if (shape == "ring") e.Graphics.DrawEllipse(pen, border);
            else e.Graphics.DrawRectangle(pen, border);
            e.Graphics.FillRectangle(pen.Brush, caption);
            if (shape == "arrow") {
                int x = Math.Min(Math.Max(caption.Left + caption.Width / 2, border.Left + 3), border.Right - 3);
                bool above = caption.Top < border.Top;
                int y = above ? border.Top : border.Bottom;
                int dy = above ? -8 : 8;
                e.Graphics.FillPolygon(pen.Brush, new [] {
                    new Point(x, y), new Point(x - 7, y + dy), new Point(x + 7, y + dy)
                });
            }
            TextRenderer.DrawText(e.Graphics, mark, SystemFonts.MessageBoxFont, caption, Color.Black,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }
    }
}

// A still line along the edge of the screen that Pagoda is using. Only the line exists: the region cuts
// the middle out, so there is nothing there to cover an app or take a click.
internal sealed class ControlFrame : Form {
    internal const int Line = 3;
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var p = base.CreateParams; p.ExStyle |= 0x080800A0; return p; }
    }
    internal static Region Edge(Size size, int line) {
        var edge = new Region(new Rectangle(Point.Empty, size));
        edge.Exclude(new Rectangle(line, line, size.Width - 2 * line, size.Height - 2 * line));
        return edge;
    }
    // Six hex digits from Pagoda's palette. Anything else keeps the default.
    internal static Color Accent(string value) {
        if (value == null || !Regex.IsMatch(value, @"^[0-9A-Fa-f]{6}\z")) value = "FFC53D";
        return Color.FromArgb(255, Color.FromArgb(Convert.ToInt32(value, 16)));
    }
    internal ControlFrame(Rectangle screen, int line, Color color) {
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.Manual;
        TopMost = true;
        ShowInTaskbar = false;
        FormBorderStyle = FormBorderStyle.None;
        BackColor = color;
        Bounds = screen;
        Region = Edge(screen.Size, line);
    }
}

internal static partial class Drive {
    // Overlay captions follow the language Pagoda passes in ORBIT_LANGUAGE. App names and control labels stay as read.
    static bool chinese = Environment.GetEnvironmentVariable("ORBIT_LANGUAGE") == "zh-CN";
    static readonly Dictionary<string, string> Chinese = new Dictionary<string, string> {
        {"Screen on", "屏幕会话已开启"}, {"Full auto", "全自动"},
        {"App behind Pagoda", "Pagoda 后方的应用"},
        {"Guide", "引导"},
        {"Dry-run", "仅预演"},
        {"Pointer-free", "不移动指针"},
        {"Move to pause   /   Esc twice to stop", "移动鼠标可暂停   /   连按两次 Esc 可停止"},
        {"Move to pause   /   Esc twice or say stop", "移动鼠标可暂停   /   连按两次 Esc 或说“停止”"},
        {"Paused", "已暂停"},
        {"Press F8 to approve once", "按 F8 批准一次"},
        {"Runs in {0} s", "{0} 秒后执行"},
        {"F8 runs it now, moving cancels", "按 F8 立即执行，移动鼠标取消"},
        {"Click here", "点击此处"},
        {"Use {0} {1} without moving the pointer", "不移动指针，使用 {0} {1}"},
        {"Wait {0} ms", "等待 {0} 毫秒"},
    };
    internal static string T(string english, params object[] args) {
        string pattern;
        if (!chinese || !Chinese.TryGetValue(english, out pattern)) pattern = english;
        return args.Length == 0 ? pattern : String.Format(pattern, args);
    }
    [DllImport("user32")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32")] static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("kernel32")] static extern uint GetCurrentThreadId();
    [DllImport("user32", CharSet = CharSet.Unicode)]
    static extern bool GetUserObjectInformation(IntPtr obj, int index, StringBuilder name, int bytes, out int needed);
    [DllImport("user32")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32")] static extern bool ShowWindow(IntPtr handle, int command);
    static IntPtr indicatorHandle;
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32")] static extern IntPtr GetWindow(IntPtr window, uint relation);
    [DllImport("user32")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32")] static extern bool SetProcessDpiAwarenessContext(IntPtr mode);
    [DllImport("user32")] static extern bool GetWindowDisplayAffinity(IntPtr window, out uint affinity);
    [DllImport("user32", CharSet = CharSet.Unicode)]
    static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8000000 };
    static Indicator indicator;
    static ControlFrame controlFrame;
    [DllImport("user32")] static extern uint GetDpiForWindow(IntPtr handle);
    static IntPtr window;
    static int pid, framePid;
    static string app, exe;
    static string requestedApp;
    static bool preview, guideOnly, semanticOnly, guideVoice, fullMode;
    static readonly List<GuideFrame> guideFrames = new List<GuideFrame>();

    static void Require(bool ok) {
        if (!ok) throw new InvalidOperationException();
    }
    static bool DefaultDesktop(IntPtr handle) {
        int needed;
        var name = new StringBuilder(128);
        return handle != IntPtr.Zero && GetUserObjectInformation(handle, 2, name, 256, out needed)
            && String.Equals(name.ToString(), "Default", StringComparison.OrdinalIgnoreCase);
    }
    static void Desktop() {
        IntPtr input = OpenInputDesktop(0, false, 1);
        try { Require(DefaultDesktop(input) && DefaultDesktop(GetThreadDesktop(GetCurrentThreadId()))); }
        finally { if (input != IntPtr.Zero) CloseDesktop(input); }
    }
    // Shells, system tools, sign-in and permission prompts, password managers, remote sessions and
    // Pagoda itself. Matches neverDriven in apps.ts. Refused before a single control is read.
    static readonly HashSet<string> Never = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        "cmd","powershell","pwsh","WindowsTerminal","wt","OpenConsole","conhost","regedit","mmc","taskmgr",
        "consent","LogonUI","LockApp","CredentialUIBroker","SecHealthUI","SecurityHealthHost",
        "UserAccountControlSettings","KeePass","KeePassXC","1Password","Bitwarden","Dashlane","LastPass","Enpass",
        "mstsc","msrdc","Pagoda","Orbit","OrbitDrive","OrbitSnip","electron"
    };
    static readonly Dictionary<string, string> Friendly = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
        {"CalculatorApp","Calculator"}, {"Notepad","Notepad"}, {"mspaint","Paint"}, {"explorer","File Explorer"},
        {"SystemSettings","Settings"}, {"msedge","Microsoft Edge"}, {"chrome","Google Chrome"}, {"firefox","Firefox"},
        {"WINWORD","Word"}, {"EXCEL","Excel"}, {"POWERPNT","PowerPoint"}, {"OUTLOOK","Outlook"}, {"olk","Outlook"}
    };
    internal static string SafeName(string text) {
        string clean = Regex.Replace(text ?? "", @"[^\p{L}\p{N} _.()&+-]", "").Trim();
        return clean.Length > 60 ? clean.Substring(0, 60).Trim() : clean;
    }
    // Store apps draw inside ApplicationFrameHost. Their controls belong to the CoreWindow child's process.
    static int ContentProcess(IntPtr frame, int owner) {
        using (var process = Process.GetProcessById(owner))
            if (!String.Equals(Path.GetFileName(process.MainModule.FileName), "ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase))
                return owner;
        for (IntPtr child = FindWindowEx(frame, IntPtr.Zero, "Windows.UI.Core.CoreWindow", null); child != IntPtr.Zero;
             child = FindWindowEx(frame, child, "Windows.UI.Core.CoreWindow", null)) {
            int id;
            if (GetWindowThreadProcessId(child, out id) != 0 && id != owner) return id;
        }
        throw new InvalidOperationException();
    }
    // Returns the display name and the program file. Elevated or protected processes throw here.
    static string[] Identify(int id) {
        using (var process = Process.GetProcessById(id)) {
            var module = process.MainModule;
            string file = Path.GetFileName(module.FileName), stem = Path.GetFileNameWithoutExtension(file);
            Require(!Never.Contains(stem) && SafeName(file) == file && file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase));
            string name;
            if (!Friendly.TryGetValue(stem, out name)) name = SafeName(module.FileVersionInfo.FileDescription);
            if (name.Length == 0) name = SafeName(stem);
            Require(name.Length > 0);
            return new [] { name, file };
        }
    }
    static void CheckWindow() {
        Require(!paused && IsWindowVisible(indicatorHandle));
        if (layout != null) Require(SameDisplays(layout, Displays()));
        Desktop();
        uint affinity;
        int current;
        Require(window != IntPtr.Zero && window == GetForegroundWindow()
            && GetWindowThreadProcessId(window, out current) != 0 && current == framePid
            && GetWindow(window, 4) == IntPtr.Zero && ContentProcess(window, framePid) == pid && Identify(pid)[1] == exe
            && GetWindowDisplayAffinity(window, out affinity) && affinity == 0);
    }

    internal sealed class Target {
        public string kind, label;
        public int x, y, width, height;
        public bool focused;
        internal string identity, type;
        internal bool guarded, withheld, instruction;
        // Every step on a withheld control is refused, so Pagoda must not offer it to a model.
        public bool hidden { get { return withheld; } }
        internal Point Center { get { return new Point(x + width / 2, y + height / 2); } }
    }
    internal const int MaxItems = 150;
    // Only the completeness bit is retained. Never collect the names of omitted controls.
    internal sealed class ScannedTargets : List<Target> {
        internal bool Complete = true;
        internal bool VerifiedProgram;
        internal bool AutoContext { get { return Complete && VerifiedProgram; } }
        internal void Unknown() { Complete = false; }
        internal bool WithinBounds(int count, int depth) {
            if (count > 1000 || depth > 40 || Count >= MaxItems) { Unknown(); return false; }
            return true;
        }
    }
    internal static string Kind(ControlType t) {
        if (t == ControlType.Button || t == ControlType.SplitButton) return "button";
        if (t == ControlType.Hyperlink) return "link";
        if (t == ControlType.MenuItem) return "menu item";
        if (t == ControlType.TabItem) return "tab";
        if (t == ControlType.ListItem || t == ControlType.DataItem) return "list item";
        if (t == ControlType.TreeItem) return "tree item";
        if (t == ControlType.CheckBox) return "checkbox";
        if (t == ControlType.RadioButton) return "radio button";
        if (t == ControlType.ComboBox) return "combo box";
        if (t == ControlType.Edit) return "text field";
        if (t == ControlType.Document) return "document";
        return null;
    }
    internal static bool Editor(Target t) { return t.kind == "text field" || t.kind == "document"; }
    // Control names only. Pagoda cleans them again and hides anything that looks private.
    // Values, document text, help text, selection and window titles are never read.
    internal static string Label(string name) {
        // Formatting marks cannot reorder or conceal words in a local F8 prompt.
        string plain = Regex.Replace(name ?? "", @"\p{Cf}", "");
        string text = Regex.Replace(plain, @"[\s\p{Cc}]+", " ").Trim();
        return text.Length > 100 ? text.Substring(0, 100) : text;
    }
    internal static void ClassifyCaption(Target target, string raw) {
        target.label = Label(raw);
        target.withheld = Withhold(raw);
        target.instruction = InstructionCaption(raw != null && raw.Length <= 100 ? raw : target.label);
        target.guarded = raw != null && raw.Length > 60;
    }
    static void Visit(AutomationElement e, ScannedTargets items, int depth, ref int count) {
        if (!items.WithinBounds(++count, depth)) return;
        var current = e.Current;
        var type = current.ControlType;
        // With a picture, a password field is painted over and left out of the list. While it takes the keys, nothing is read.
        if (current.IsPassword) { items.Unknown(); Require(pictured && !current.HasKeyboardFocus); return; }
        if (pictured && IsVault(type, current.Name)) { items.Unknown(); return; }
        // Nested windows are other surfaces, such as dialogs or embedded processes. Leave them out.
        if (current.IsOffscreen) return;
        if (type == ControlType.Window && depth > 0) { items.Unknown(); return; }
        if (type == ControlType.Text || type == ControlType.Image) return;
        string kind = Kind(type);
        if (kind != null && current.IsEnabled && current.ProcessId == pid) {
            var r = current.BoundingRectangle;
            if (!r.IsEmpty && r.Width >= 6 && r.Height >= 6 && r.Width <= 16384 && r.Height <= 16384) {
                var target = new Target { kind = kind, type = type.ProgrammaticName,
                    x = (int)r.X, y = (int)r.Y, width = (int)r.Width, height = (int)r.Height,
                    focused = current.HasKeyboardFocus, identity = String.Join(",", e.GetRuntimeId()) };
                ClassifyCaption(target, current.Name);
                if (OnDisplay(target.Center, layout) && GetAncestor(WindowFromPoint(target.Center), 2) == window) {
                    if (target.withheld) items.Unknown();
                    items.Add(target);
                } else items.Unknown();
            } else items.Unknown();
        } else if (kind != null && current.IsEnabled) items.Unknown();
        // Lists, trees, menus, tabs, panes and documents (web pages) hold more controls. Other controls are leaves.
        if (kind != null && kind != "document" && kind != "list item" && kind != "tree item" && kind != "menu item" && kind != "tab")
            return;
        var walker = TreeWalker.ControlViewWalker;
        for (var child = walker.GetFirstChild(e); child != null; child = walker.GetNextSibling(child))
            Visit(child, items, depth + 1, ref count);
    }
    // The point may land on a label or icon inside the target. Walk up a few levels to the target itself,
    // but stop at any other control: then the click would land on something else.
    internal static AutomationElement Owner(AutomationElement hit, string identity) {
        var walker = TreeWalker.ControlViewWalker;
        for (int level = 0; hit != null && level < 6; level++, hit = walker.GetParent(hit)) {
            if (String.Join(",", hit.GetRuntimeId()) == identity) return hit;
            if (Kind(hit.Current.ControlType) != null) return null;
        }
        return null;
    }
    static ScannedTargets Inspect() {
        CheckWindow();
        var items = new ScannedTargets();
        int count = 0;
        Visit(AutomationElement.FromHandle(window), items, 0, ref count);
        Require(items.Count > 0 && items.Count <= MaxItems);
        CheckWindow();
        if (fullMode) items.VerifiedProgram = VerifiedLocalProgram();
        return items;
    }
    static string Fingerprint(List<Target> items) {
        var result = new StringBuilder(Json.Serialize(items));
        foreach (var item in items) result.Append('|').Append(item.identity).Append(item.withheld ? 'x' : '-').Append(item.guarded ? 'g' : '-').Append(item.instruction ? 'i' : '-');
        if (fullMode) {
            var scanned = items as ScannedTargets;
            result.Append('|').Append(scanned != null && scanned.Complete ? 'c' : '?')
                .Append(scanned != null && scanned.VerifiedProgram ? 'v' : '?');
        }
        return result.ToString();
    }
    // Send only an explicit, non-content marker for a withheld caption. Keep the local target's
    // identity, number, real caption and guard for revalidation and never reassign another target its ID.
    internal static string ObservationCaption(Target t) {
        return t.withheld || t.instruction
            ? (t.instruction ? "[prompt injection withheld]" : "[withheld credential]") : t.label;
    }
    internal static object[] ObservationItems(List<Target> items) {
        var rows = new object[items.Count];
        for (int i = 0; i < items.Count; i++) {
            var t = items[i];
            rows[i] = new { t.kind, label = ObservationCaption(t),
                t.x, t.y, t.width, t.height, t.focused };
        }
        return rows;
    }
    static Bitmap Sample(Target t) {
        // Read only a small, central patch inside a verified button. A modal,
        // tooltip or unrelated window covering it invalidates the reading.
        int w = Math.Min(96, t.width - 4), h = Math.Min(64, t.height - 4);
        int x = t.Center.X - w / 2, y = t.Center.Y - h / 2;
        foreach (var p in new [] { t.Center, new Point(x,y), new Point(x+w-1,y),
                                   new Point(x,y+h-1), new Point(x+w-1,y+h-1) })
            Require(OnDisplay(p, layout) && GetAncestor(WindowFromPoint(p), 2) == window);
        var hit = Owner(AutomationElement.FromPoint(new System.Windows.Point(t.Center.X, t.Center.Y)), t.identity);
        Require(hit != null && !hit.Current.IsPassword && hit.Current.ProcessId == pid
            && String.Join(",", hit.GetRuntimeId()) == t.identity);
        using (var patch = new Bitmap(w, h))
        using (var capture = Graphics.FromImage(patch)) {
            CheckWindow();
            capture.CopyFromScreen(x, y, 0, 0, patch.Size);
            CheckWindow();
            return new Bitmap(patch, Math.Min(4, w / 2), Math.Min(4, h / 2));
        }
    }
    static Size FrameSize(Rectangle bounds) {
        double scale = Math.Min(0.5, 800.0 / Math.Max(bounds.Width, bounds.Height));
        return new Size((int)(bounds.Width * scale), (int)(bounds.Height * scale));
    }
    static byte[] Frame(List<Target> items, Rectangle bounds, Func<Target, Bitmap> sampleButton) {
        double scale = Math.Min(0.5, 800.0 / Math.Max(bounds.Width, bounds.Height));
        var size = FrameSize(bounds);
        using (var frame = new Bitmap(size.Width, size.Height))
        using (var g = Graphics.FromImage(frame))
        using (var stream = new MemoryStream()) {
            g.Clear(Color.Black);
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.SingleBitPerPixelGridFit;
            for (int i = 0; i < items.Count; i++) {
                var t = items[i];
                var box = new Rectangle(t.x, t.y, t.width, t.height);
                if (!bounds.Contains(box)) continue;
                var rect = new RectangleF((float)((t.x - bounds.X) * scale), (float)((t.y - bounds.Y) * scale),
                    (float)(t.width * scale), (float)(t.height * scale));
                // The only source pixels in the overview are at most 4x4 binary
                // brightness samples per known button. Never sample editor content.
                if (t.kind == "button") {
                    using (var sample = sampleButton(t)) {
                        Require(sample.Width <= 4 && sample.Height <= 4);
                        for (int y = 0; y < sample.Height; y++)
                            for (int x = 0; x < sample.Width; x++)
                                sample.SetPixel(x, y, sample.GetPixel(x, y).GetBrightness() > .5 ? Color.Gray : Color.DimGray);
                        g.DrawImage(sample, rect);
                    }
                } else g.FillRectangle(Brushes.DarkSlateGray, rect);
                g.DrawString((i + 1).ToString(), SystemFonts.DefaultFont, Brushes.White, rect);
            }
            frame.Save(stream, ImageFormat.Png);
            return stream.ToArray();
        }
    }
    // The helper is per-monitor-v2 aware. UI Automation, screenshots, hit
    // testing and the virtual desktop all use physical pixels, not Electron DIPs.
    static Rectangle[] Displays() {
        var screens = Screen.AllScreens;
        var result = new Rectangle[screens.Length];
        for (int i = 0; i < screens.Length; i++) result[i] = screens[i].Bounds;
        return result;
    }
    static bool OnDisplay(Point point, Rectangle[] displays) {
        foreach (var display in displays) if (display.Contains(point)) return true;
        return false;
    }
    static bool SameDisplays(Rectangle[] a, Rectangle[] b) {
        if (a.Length == 0 || a.Length != b.Length) return false;
        for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false;
        return true;
    }
    static Rectangle Overview(List<Target> items, Rectangle[] displays) {
        Rectangle area = Rectangle.Empty;
        foreach (var item in items) {
            Require(OnDisplay(item.Center, displays));
            foreach (var display in displays) {
                if (!display.IntersectsWith(new Rectangle(item.x, item.y, item.width, item.height))) continue;
                area = area.IsEmpty ? display : Rectangle.Union(area, display);
            }
        }
        Require(area.Width > 0 && area.Height > 0);
        return area;
    }
    static Rectangle[] layout;
    static string snapshot;
    static bool identified;
    // Give the parent only the program identity first. No UIA tree or pixels
    // until the owner’s app lists have been applied for this observation.
    static void IdentifyWindow() {
        if (window == IntPtr.Zero) {
            Desktop();
            layout = Displays();
            window = GetForegroundWindow();
            Require(window != IntPtr.Zero && GetWindowThreadProcessId(window, out framePid) != 0);
            pid = ContentProcess(window, framePid);
            var identity = Identify(pid);
            app = identity[0];
            exe = identity[1];
            Require(requestedApp == "any" || String.Equals(requestedApp, app, StringComparison.OrdinalIgnoreCase)
                || String.Equals(requestedApp, Path.GetFileNameWithoutExtension(exe), StringComparison.OrdinalIgnoreCase));
        }
        CheckWindow();
        identified = true;
        ShowFrame();
        Send("window", ",\"app\":" + Quote(app) + ",\"exe\":" + Quote(exe));
    }
    // Only a session that can send input has a frame. It stays, paused or not, until the session ends.
    static void ShowFrame() {
        if (preview || controlFrame != null) return;
        indicator.Invoke((Action)delegate {
            int line = Math.Max(ControlFrame.Line, ControlFrame.Line * (int)GetDpiForWindow(window) / 96);
            controlFrame = new ControlFrame(Screen.FromHandle(window).Bounds, line,
                ControlFrame.Accent(Environment.GetEnvironmentVariable("ORBIT_ACCENT")));
            controlFrame.Show();
        });
    }
    static void ReadScreen(bool image) {
        Require(identified);
        identified = false;
        shape = null;
        pictured = false;
        var items = Inspect();
        string before = Fingerprint(items);
        var area = Overview(items, layout);
        byte[] png = image ? Frame(items, area, Sample) : null;
        Require(before == Fingerprint(Inspect()) && !paused);
        snapshot = before;
        // The parent uses the last value to show the F8 state instead of claiming immediate input.
        SendFrame(items, area, image ? FrameSize(area) : Fit(area.Size, 1920, 3700), png, fullMode && items.AutoContext);
    }
    /// For the short runs that have no session, such as dictation.
    static void Emit(object message) {
        lock (Json) {
            Console.WriteLine(Json.Serialize(message));
            Console.Out.Flush();
        }
    }
    internal static Rectangle[] GuideBounds(Target t, Rectangle monitor, bool numbered = false) {
        int tipWidth = numbered ? 34 : 130;
        Require(monitor.Contains(t.Center) && monitor.Width >= tipWidth + 10 && monitor.Height >= 80);
        var box = Rectangle.Intersect(monitor,
            Rectangle.Inflate(new Rectangle(t.x, t.y, t.width, t.height), 5, 5));
        Require(box.Width >= 6 && box.Height >= 6);
        int left = Math.Max(monitor.Left, Math.Min(t.Center.X - tipWidth / 2, monitor.Right - tipWidth));
        int top = box.Top - 46 >= monitor.Top ? box.Top - 46 : box.Bottom + 12;
        var tip = new Rectangle(left, top, tipWidth, 34);
        Require(monitor.Contains(tip) && !box.IntersectsWith(tip));
        return new [] { box, tip };
    }
    internal sealed class GuideMark {
        public int Index;
        public string Shape;
    }
    internal static List<GuideMark> GuideMarks(string line) {
        Require(line.Length <= 60 && Regex.IsMatch(line, @"^[1-9]\d{0,2}:(?:box|ring|arrow)(?: [1-9]\d{0,2}:(?:box|ring|arrow)){0,2}\z"));
        var result = new List<GuideMark>();
        var seen = new HashSet<int>();
        foreach (var piece in line.Split(' ')) {
            var parts = piece.Split(':');
            int index = Int32.Parse(parts[0]) - 1;
            Require(index >= 0 && index < MaxItems && seen.Add(index));
            result.Add(new GuideMark { Index = index, Shape = parts[1] });
        }
        return result;
    }
    static void PointOut(string line) {
        Require(guideOnly && preview && snapshot != null && guideFrames.Count == 0);
        var marks = GuideMarks(line);
        var items = Inspect();
        Require(Fingerprint(items) == snapshot);
        var positions = new List<Rectangle[]>();
        var named = new List<Target>();
        foreach (var mark in marks) {
            Require(mark.Index < items.Count);
            var t = items[mark.Index];
            Require(!Editor(t));
            Hit(t, false);
            var bounds = GuideBounds(t, Screen.FromPoint(t.Center).Bounds, marks.Count > 1);
            foreach (var other in positions)
                Require(!bounds[0].IntersectsWith(other[0]) && !bounds[0].IntersectsWith(other[1])
                    && !bounds[1].IntersectsWith(other[0]) && !bounds[1].IntersectsWith(other[1]));
            positions.Add(bounds);
            named.Add(t);
        }
        CheckWindow();
        indicator.Invoke((Action)delegate {
            Require(!paused && GetForegroundWindow() == window);
            for (int i = 0; i < marks.Count; i++) {
                var bounds = positions[i];
                var frame = new GuideFrame(bounds[0], bounds[1], marks[i].Shape,
                    marks.Count == 1 ? T("Click here") : (i + 1).ToString());
                guideFrames.Add(frame);
                frame.Show();
                frame.Refresh();
            }
        });
        snapshot = null;
        bool voice = false;
        if (guideVoice)
            indicator.Invoke((Action)delegate { if (!paused && GetForegroundWindow() == window) voice = SpeakGuide(named); });
        Send("pointed", ",\"frame\":" + frameId + ",\"voice\":\"" + (!guideVoice ? "off" : voice ? "spoken" : "missing") + "\"");
    }
    // Pause must also interrupt a blocking F8 review. Never let a resume overtake
    // the worker that is unwinding a previous reading or pending input.
    static readonly BlockingCollection<Request> Commands = new BlockingCollection<Request>(2);
    static void Receive() {
        try {
            for (Request request; (request = Next(input)) != null && request.Type != "stop";) {
                if (request.Type == "pause") {
                    Require(!preview);
                    indicator.Invoke((Action)delegate { Interrupt(false); });
                } else Require(Commands.TryAdd(request));
            }
        } catch { }
        finally { Environment.Exit(0); }
    }
    static void Work() {
        try {
            foreach (var request in Commands.GetConsumingEnumerable()) {
                if (request.Type == "resume") { Resume(); continue; }
                if (paused) continue;
                try {
                    if (request.Type == "look") IdentifyWindow();
                    else if (request.Type == "read") {
                        Require(!semanticOnly || request.Text == "none");
                        if (request.Text == "window") ReadPicture(request.Edge, request.Kilopixels);
                        else ReadScreen(request.Text == "overview");
                    }
                    else {
                        // Everything else is about the last frame that was sent, and no other.
                        Require(request.Frame == frameId);
                        if (request.Type == "point") PointOut(request.Text);
                        else if (request.Type == "again") Again();
                        else {
                            Require(!preview && request.Step > stepId);
                            stepId = request.Step;
                            string line = StepLine(request);
                            if (semanticOnly) ExecuteSemantic(line);
                            else Execute(line);
                        }
                    }
                } catch { if (!paused) throw; }
            }
        } catch { }
        finally { Environment.Exit(0); }
    }
    [STAThread]
    static void Main(string[] args) {
        try {
            if (args.Length == 1 && args[0] == "--check-desktop") {
                Require(Console.IsOutputRedirected);
                Require(!new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator));
                Desktop();
                Emit(new { desktop = true });
                return;
            }
            if (args.Length == 1 && (args[0] == "--talk" || args[0] == "--speech-languages")
                || args.Length == 2 && args[0] == "--talk-local") {
                Console.OutputEncoding = new UTF8Encoding(false);
                if (args[0] == "--speech-languages") SpeechLanguages();
                else Talk(args.Length == 2, args.Length == 2 ? args[1] : "");
                return;
            }
            if (args.Length == 2 && (args[0] == "--open-app" || args[0] == "--find-app" || args[0] == "--front-app")) {
                Require(Console.IsOutputRedirected);
                Require(!new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator));
                OpenApp(args[1], args[0]);
                return;
            }
            bool listen = args.Length == 4 && args[3] == "listen" && (args[2] == "input" || args[2] == "semantic" || args[2] == "full");
            Require((args.Length == 3 || listen) && args[0] == "--session" && Console.IsInputRedirected
                && (args[2] == "preview" || args[2] == "guide" || args[2] == "input" || args[2] == "semantic" || args[2] == "guide-voice" || args[2] == "full"));
            requestedApp = args[1];
            fullMode = args[2] == "full";
            guideVoice = args[2] == "guide-voice";
            guideOnly = args[2] == "guide" || guideVoice;
            semanticOnly = args[2] == "semantic";
            preview = args[2] == "preview" || guideOnly;
            Require(!new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator));
            Begin();
            Desktop();
            Require(SetProcessDpiAwarenessContext(new IntPtr(-4)));
            indicator = new Indicator();
            indicator.Status.Text = "Pagoda Drive   /   " + (fullMode ? T("Full auto") + "   /   " : "") + T("Screen on") + "   /   " + (requestedApp == "any" ? T("App behind Pagoda") : requestedApp)
                + (guideOnly ? "   /   " + T("Guide") : preview ? "   /   " + T("Dry-run") : semanticOnly ? "   /   " + T("Pointer-free") : "")
                + "\n" + T(listen ? "Move to pause   /   Esc twice or say stop" : "Move to pause   /   Esc twice to stop");
            var watch = new System.Windows.Forms.Timer { Interval = 150 };
            watch.Tick += delegate {
                if (paused) return;
                try {
                    Desktop();
                    Require(indicator.Visible && indicator.WindowState != FormWindowState.Minimized
                        && (window == IntPtr.Zero || window == GetForegroundWindow()));
                } catch { Interrupt(false); }
            };
            indicator.Shown += delegate {
                indicatorHandle = indicator.Handle;
                if (!IsWindowVisible(indicatorHandle)) ShowWindow(indicatorHandle, 4);
                if (!IsWindowVisible(indicatorHandle)) { indicator.Close(); return; }
                indicator.Refresh();
                Listen();
                if (listen) {
                    bool heard = ListenForStop();
                    Send("listening", ",\"heard\":" + Flag(heard), null, false);
                    if (!heard) { indicator.Close(); return; }
                }
                watch.Start();
                new Thread(Work) { IsBackground = true }.Start();
                new Thread(Receive) { IsBackground = true }.Start();
            };
            Application.Run(indicator);
            watch.Dispose();
            StopListening();
        } catch { Environment.Exit(1); }
    }
}
