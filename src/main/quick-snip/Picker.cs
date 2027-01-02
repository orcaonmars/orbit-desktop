// Compiled only into the interactive picker and its offline fixture. This entry point
// never starts a Drive session, installs hooks, accepts coordinates or reads the clipboard.
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Windows.Automation;
using System.Windows.Forms;

internal sealed class OrbitSnip : Form {
    Point? anchor;
    Point end;
    internal Rectangle Selection;
    readonly Timer expiry = new Timer { Interval = 45000 };

    [STAThread]
    public static int Main(string[] args) {
        try {
            if (args.Length != 1 || args[0] != "--choose-region" ||
                !Console.IsOutputRedirected || !Console.IsInputRedirected) return 1;
            Console.OutputEncoding = new UTF8Encoding(false);
            return Drive.PickRegion();
        } catch { return 1; }
    }

    internal OrbitSnip(Rectangle bounds) {
        AutoScaleMode = AutoScaleMode.None;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        Text = "Pagoda: select part of the active window";
        AccessibleName = "Drag to select, or use arrow keys and Space to mark two corners. Escape cancels.";
        Bounds = bounds;
        TopMost = true;
        DoubleBuffered = true;
        BackColor = Color.Black;
        Opacity = .36;
        Cursor = Cursors.Cross;
        end = new Point(Width / 2, Height / 2);
        expiry.Tick += delegate { Close(); };
    }

    protected override void OnShown(EventArgs e) {
        base.OnShown(e);
        expiry.Start();
    }
    protected override void OnFormClosed(FormClosedEventArgs e) { expiry.Dispose(); base.OnFormClosed(e); }
    protected override void OnDeactivate(EventArgs e) {
        if (Visible && DialogResult != DialogResult.OK) Close();
        base.OnDeactivate(e);
    }
    protected override void WndProc(ref Message m) {
        // Cancel rather than reinterpret a selection across a scale or display change.
        if (Visible && (m.Msg == 0x02E0 || m.Msg == 0x007E)) { Close(); return; }
        base.WndProc(ref m);
    }
    internal static Rectangle Box(Point a, Point b) {
        return Rectangle.FromLTRB(Math.Min(a.X, b.X), Math.Min(a.Y, b.Y), Math.Max(a.X, b.X), Math.Max(a.Y, b.Y));
    }
    void Finish(Point b) {
        if (!Visible || !Focused || !anchor.HasValue) return;
        var area = Box(anchor.Value, b);
        if (!ClientRectangle.Contains(area)) { Close(); return; }
        Selection = RectangleToScreen(area);
        DialogResult = DialogResult.OK;
    }
    protected override void OnMouseDown(MouseEventArgs e) {
        if (e.Button != MouseButtons.Left) { Close(); return; }
        anchor = end = e.Location;
        Invalidate();
    }
    protected override void OnMouseMove(MouseEventArgs e) {
        if (e.Button != MouseButtons.Left || !anchor.HasValue) return;
        end = e.Location;
        Invalidate();
    }
    protected override void OnMouseUp(MouseEventArgs e) {
        if (e.Button == MouseButtons.Left) Finish(e.Location);
    }
    protected override bool ProcessCmdKey(ref Message msg, Keys keyData) {
        int step = (keyData & Keys.Shift) != 0 ? 16 : 1;
        switch (keyData & Keys.KeyCode) {
            case Keys.Escape: Close(); return true;
            case Keys.Left: end.X = Math.Max(0, end.X - step); break;
            case Keys.Right: end.X = Math.Min(Width, end.X + step); break;
            case Keys.Up: end.Y = Math.Max(0, end.Y - step); break;
            case Keys.Down: end.Y = Math.Min(Height, end.Y + step); break;
            case Keys.Space:
                if (anchor.HasValue) Finish(end);
                else anchor = end;
                break;
            default: return base.ProcessCmdKey(ref msg, keyData);
        }
        Invalidate();
        return true;
    }
    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        var g = e.Graphics;
        if (anchor.HasValue) g.FillRectangle(Brushes.White, Box(anchor.Value, end));
        using (var line = new Pen(Color.Gold, 3)) {
            g.DrawLine(line, end.X, 0, end.X, Height);
            g.DrawLine(line, 0, end.Y, Width, end.Y);
        }
    }

    internal static void WriteSelection(Rectangle area, Rectangle permitted, Action check,
            Action<Graphics, Rectangle> copy, Stream output) {
        if (!permitted.Contains(area) || area.Width < 8 || area.Height < 8 ||
            area.Width > 4096 || area.Height > 4096 || (long)area.Width * area.Height > 8294400)
            throw new InvalidOperationException();
        check();
        using (var bitmap = new Bitmap(area.Width, area.Height, PixelFormat.Format24bppRgb)) {
            using (var g = Graphics.FromImage(bitmap)) copy(g, area);
            check();
            double scale = Math.Min(1, 1600.0 / Math.Max(area.Width, area.Height));
            using (var preview = new Bitmap(bitmap, (int)Math.Round(area.Width * scale), (int)Math.Round(area.Height * scale)))
            using (var bytes = new MemoryStream()) {
                preview.Save(bytes, ImageFormat.Png);
                if (bytes.Length > 4194304) throw new InvalidOperationException();
                bytes.WriteTo(output);
            }
        }
    }
}

// Use the exact desktop, executable, app identity and physical-display checks used
// elsewhere in Pagoda, without importing a second copy of the blocked-app list.
internal static partial class Drive {
    [StructLayout(LayoutKind.Sequential)]
    struct Edges { internal int left, top, right, bottom; }
    [DllImport("user32")] static extern bool GetClientRect(IntPtr handle, out Edges bounds);
    [DllImport("user32")] static extern bool ClientToScreen(IntPtr handle, ref Point point);
    [DllImport("user32")] static extern bool GetWindowRect(IntPtr handle, out Edges bounds);
    [DllImport("dwmapi")] static extern int DwmFlush();

    static Rectangle ClientArea() {
        Edges box;
        var point = new Point();
        Require(GetClientRect(window, out box) && ClientToScreen(window, ref point));
        return new Rectangle(point.X, point.Y, box.right, box.bottom);
    }
    internal static void ShowBanner(Func<bool> visible, Action show) {
        // The launcher's console is hidden. Windows may honor its startup flag
        // on the very first ShowWindow, so explicitly verify the banner.
        if (!visible()) show();
        Require(visible());
    }
    internal static void PermitElement(bool root, bool owned, bool nested, bool password) {
        Require(owned && !password && (root || !nested));
    }
    static void CheckArea(AutomationElement element, Rectangle area, int depth, ref int count) {
        // No names, text or values. Refuse password areas and incomplete inspections.
        Require(depth < 50 && ++count <= 2500);
        var bounds = element.Current.BoundingRectangle;
        if (bounds.IsEmpty || (bounds.Right > area.Left && bounds.Left < area.Right &&
                bounds.Bottom > area.Top && bounds.Top < area.Bottom)) {
            var current = element.Current;
            PermitElement(depth == 0, current.ProcessId == pid || (depth == 0 && current.ProcessId == framePid),
                current.ControlType == ControlType.Window, current.IsPassword);
        }
        // A child can extend beyond its parent's reported bounds.
        var walker = TreeWalker.ControlViewWalker;
        for (var child = walker.GetFirstChild(element); child != null; child = walker.GetNextSibling(child))
            CheckArea(child, area, depth + 1, ref count);
    }
    static void Uncovered(Rectangle area, Rectangle client, uint dpi) {
        CheckWindow();
        Require(GetDpiForWindow(window) == dpi && ClientArea() == client);
        int n = 0;
        for (var other = GetWindow(window, 3); other != IntPtr.Zero; other = GetWindow(other, 3)) {
            Require(++n <= 256);
            if (!IsWindowVisible(other)) continue;
            Edges r;
            Require(GetWindowRect(other, out r));
            Require(!area.IntersectsWith(Rectangle.FromLTRB(r.left, r.top, r.right, r.bottom)));
        }
        foreach (var p in new [] { area.Location, new Point(area.Right - 1, area.Top),
                new Point(area.Left, area.Bottom - 1), new Point(area.Right - 1, area.Bottom - 1),
                new Point(area.Left + area.Width / 2, area.Top + area.Height / 2) }) {
            Require(GetAncestor(WindowFromPoint(p), 2) == window);
        }
        CheckWindow();
    }
    internal static int PickRegion() {
        Require(!new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator));
        Desktop();
        Require(SetProcessDpiAwarenessContext(new IntPtr(-4)));
        var display = Screen.FromPoint(Cursor.Position).Bounds;
        requestedApp = "any";
        using (var banner = new Indicator()) {
            banner.Bounds = new Rectangle(display.X, display.Y, display.Width,
                Math.Min(display.Height / 4, Math.Max(64, SystemFonts.MessageBoxFont.Height * 4)));
            banner.Status.Text = "Pagoda: Snip to ask   /   Drag in the active window, or mark two corners with arrows and Space."
                + "\nEsc cancels. Keep private details outside the box. Review before sending.";
            banner.BackColor = SystemInformation.HighContrast ? SystemColors.Info : Color.FromArgb(36, 36, 36);
            banner.ForeColor = SystemInformation.HighContrast ? SystemColors.InfoText : Color.White;
            banner.Show();
            indicatorHandle = banner.Handle;
            ShowBanner(() => IsWindowVisible(indicatorHandle), () => ShowWindow(indicatorHandle, 4));
            banner.Refresh();
            IdentifyWindow();
            // The main process applies the current app policy before it grants the picker.
            Require(Console.ReadLine() == "choose");
            CheckWindow();
            banner.Status.Text = "Pagoda: Snip to ask in " + app + "   /   Drag, or mark two corners with arrows and Space."
                + "\nEsc cancels. Keep private details outside the box. Review before sending.";
            banner.Refresh();
            var client = ClientArea();
            uint dpi = GetDpiForWindow(window);
            Require(dpi > 0);
            var area = Rectangle.Intersect(client, Rectangle.FromLTRB(display.Left,
                banner.Bottom, display.Right, display.Bottom));
            Require(area.Width >= 8 && area.Height >= 8);
            using (var chooser = new OrbitSnip(area)) {
                if (chooser.ShowDialog() != DialogResult.OK) return 2;
                Require(DwmFlush() == 0);
                banner.Status.Text = "Pagoda: Checking your selection. Nothing has been sent.";
                banner.Refresh();
                Rectangle chosen = chooser.Selection;
                OrbitSnip.WriteSelection(chosen, area, delegate {
                    Uncovered(chosen, client, dpi);
                    int count = 0;
                    CheckArea(AutomationElement.FromHandle(window), chosen, 0, ref count);
                    Uncovered(chosen, client, dpi);
                }, delegate(Graphics g, Rectangle r) {
                    g.CopyFromScreen(r.Location, Point.Empty, r.Size);
                }, Console.OpenStandardOutput());
            }
        }
        return 0;
    }
}
