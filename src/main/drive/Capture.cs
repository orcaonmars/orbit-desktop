using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Graphics.Imaging;

// One picture of the window Drive works in, and of nothing else on the screen. Windows draws it from that window alone, so
// other windows, notifications and the taskbar are never part of it. Secrets are painted over before anything else happens.
internal static partial class Drive {
    [ComImport, Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICaptureInterop {
        IntPtr CreateForWindow(IntPtr window, ref Guid type);
        IntPtr CreateForMonitor(IntPtr monitor, ref Guid type);
    }
    [ComImport, Guid("5B0D3235-4DBA-4D44-865E-8F1D0E4FD04D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IBufferBytes { void GetBuffer(out IntPtr bytes, out uint length); }
    [DllImport("d3d11")] static extern int D3D11CreateDevice(IntPtr adapter, int driver, IntPtr software, uint flags,
        IntPtr levels, uint count, uint sdk, out IntPtr device, out int level, out IntPtr context);
    [DllImport("d3d11")] static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgi, out IntPtr device);
    [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out FrameEdges value, int size);
    [DllImport("user32")] static extern bool EnumChildWindows(IntPtr parent, ChildWindow each, IntPtr data);
    [DllImport("user32")] static extern bool GetWindowRect(IntPtr window, out FrameEdges value);
    delegate bool ChildWindow(IntPtr window, IntPtr data);
    [StructLayout(LayoutKind.Sequential)] internal struct FrameEdges { public int Left, Top, Right, Bottom; }

    /// Set by the last reading. A window with a password field can only be read as a picture, where the field is painted over.
    static bool pictured;
    static readonly Regex Vault = new Regex(@"\b(?:1Password|Bitwarden|KeePass(?:XC|DX)?|LastPass|Dashlane|Enpass|NordPass|Proton Pass|RoboForm|Password Manager)\b|密码管理",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    /// A page or pane that belongs to a password manager, such as its web vault in a browser.
    internal static bool IsVault(ControlType type, string name) {
        return (type == ControlType.Document || type == ControlType.Pane || type == ControlType.Window || type == ControlType.Custom || type == ControlType.Group)
            && Vault.IsMatch(name ?? "");
    }
    /// A text field whose name says that it holds something private, also when its text is shown.
    internal static bool PrivateField(ControlType type, string name) {
        string kind = Kind(type);
        return (kind == "text field" || kind == "combo box") && OnFloor(new Target { kind = "text field", label = Label(name) });
    }
    /// Every place in the window that must never be in a picture. Looks at all of it, not only at the controls Drive lists.
    static List<Rectangle> Secrets(IntPtr handle) {
        var places = new List<Rectangle>();
        var root = AutomationElement.FromHandle(handle);
        var request = new CacheRequest { TreeFilter = Automation.RawViewCondition, AutomationElementMode = AutomationElementMode.None };
        request.Add(AutomationElement.IsPasswordProperty);
        request.Add(AutomationElement.NameProperty);
        request.Add(AutomationElement.ControlTypeProperty);
        request.Add(AutomationElement.BoundingRectangleProperty);
        var kinds = new List<Condition> { new PropertyCondition(AutomationElement.IsPasswordProperty, true) };
        foreach (var type in new [] { ControlType.Edit, ControlType.ComboBox, ControlType.Document, ControlType.Pane, ControlType.Window, ControlType.Custom, ControlType.Group })
            kinds.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, type));
        AutomationElementCollection found;
        using (request.Activate()) found = root.FindAll(TreeScope.Descendants, new OrCondition(kinds.ToArray()));
        foreach (AutomationElement item in found) {
            var it = item.Cached;
            if (!it.IsPassword && !IsVault(it.ControlType, it.Name) && !PrivateField(it.ControlType, it.Name)) continue;
            var box = it.BoundingRectangle;
            if (!box.IsEmpty) places.Add(Rectangle.FromLTRB((int)Math.Floor(box.Left), (int)Math.Floor(box.Top), (int)Math.Ceiling(box.Right), (int)Math.Ceiling(box.Bottom)));
        }
        // A window of another program inside this one, such as a password manager's panel.
        EnumChildWindows(handle, delegate(IntPtr child, IntPtr data) {
            int id;
            FrameEdges edge;
            if (GetWindowThreadProcessId(child, out id) == 0 || id == pid || id == framePid || !IsWindowVisible(child) || !GetWindowRect(child, out edge)) return true;
            bool refused = true;
            try { using (var process = Process.GetProcessById(id)) refused = Never.Contains(process.ProcessName); } catch { }
            if (refused) places.Add(Rectangle.FromLTRB(edge.Left, edge.Top, edge.Right, edge.Bottom));
            return true;
        }, IntPtr.Zero);
        return places;
    }
    static Rectangle WindowBounds(IntPtr handle) {
        FrameEdges edge;
        // The visible frame, without the invisible resize border around it. This is the part Windows captures.
        Require(DwmGetWindowAttribute(handle, 9, out edge, Marshal.SizeOf(typeof(FrameEdges))) == 0);
        var bounds = Rectangle.FromLTRB(edge.Left, edge.Top, edge.Right, edge.Bottom);
        Require(bounds.Width >= 32 && bounds.Height >= 32 && bounds.Width <= 16384 && bounds.Height <= 16384);
        return bounds;
    }
    static IDirect3DDevice Device() {
        IntPtr device = IntPtr.Zero, context = IntPtr.Zero, dxgi = IntPtr.Zero, result = IntPtr.Zero;
        int level;
        try {
            // The graphics card, or Windows' own software drawing on a PC without one.
            if (D3D11CreateDevice(IntPtr.Zero, 1, IntPtr.Zero, 0x20, IntPtr.Zero, 0, 7, out device, out level, out context) != 0)
                Require(D3D11CreateDevice(IntPtr.Zero, 5, IntPtr.Zero, 0x20, IntPtr.Zero, 0, 7, out device, out level, out context) == 0);
            var type = new Guid("54ec77fa-1377-44e6-8c32-88fd5f44c84c");
            Require(Marshal.QueryInterface(device, ref type, out dxgi) == 0 && CreateDirect3D11DeviceFromDXGIDevice(dxgi, out result) == 0);
            return (IDirect3DDevice)Marshal.GetObjectForIUnknown(result);
        } finally {
            foreach (var pointer in new [] { result, dxgi, context, device }) if (pointer != IntPtr.Zero) Marshal.Release(pointer);
        }
    }
    static bool Has(string type, string property) { return Windows.Foundation.Metadata.ApiInformation.IsPropertyPresent(type, property); }
    /// The window as it looks now, at full size, or an exception. The caller owns the bitmap.
    static Bitmap CaptureWindow(IntPtr handle, Rectangle bounds) {
        Require(GraphicsCaptureSession.IsSupported());
        var interop = (ICaptureInterop)WindowsRuntimeMarshal.GetActivationFactory(typeof(GraphicsCaptureItem));
        var type = new Guid("79C3F95B-31F7-4EC2-A464-632EF5D30760");
        IntPtr made = interop.CreateForWindow(handle, ref type);
        GraphicsCaptureItem item;
        try { item = (GraphicsCaptureItem)Marshal.GetObjectForIUnknown(made); } finally { Marshal.Release(made); }
        using (var device = Device())
        using (var pool = Direct3D11CaptureFramePool.CreateFreeThreaded(device, DirectXPixelFormat.B8G8R8A8UIntNormalized, 1, item.Size))
        using (var session = pool.CreateCaptureSession(item)) {
            if (Has("Windows.Graphics.Capture.GraphicsCaptureSession", "IsCursorCaptureEnabled")) session.IsCursorCaptureEnabled = false;
            session.StartCapture();
            var clock = Stopwatch.StartNew();
            Direct3D11CaptureFrame frame;
            while ((frame = pool.TryGetNextFrame()) == null) {
                Require(clock.ElapsedMilliseconds < 3000 && !paused);
                Thread.Sleep(8);
            }
            using (frame)
            using (var copy = Copied(frame, clock)) {
                // A picture that doesn't match the window would put the masks in the wrong place.
                Require(Math.Abs(frame.ContentSize.Width - bounds.Width) <= 2 && Math.Abs(frame.ContentSize.Height - bounds.Height) <= 2);
                using (var pixels = copy.LockBuffer(BitmapBufferAccessMode.Read))
                using (var memory = pixels.CreateReference()) {
                    IntPtr start;
                    uint length;
                    ((IBufferBytes)memory).GetBuffer(out start, out length);
                    var plane = pixels.GetPlaneDescription(0);
                    Require(plane.StartIndex >= 0 && plane.Stride >= plane.Width * 4 && plane.StartIndex + (long)plane.Stride * plane.Height <= length);
                    var result = new Bitmap(Math.Min(plane.Width, bounds.Width), Math.Min(plane.Height, bounds.Height), PixelFormat.Format32bppRgb);
                    var data = result.LockBits(new Rectangle(Point.Empty, result.Size), ImageLockMode.WriteOnly, result.PixelFormat);
                    try {
                        var row = new byte[result.Width * 4];
                        for (int y = 0; y < result.Height; y++) {
                            Marshal.Copy(new IntPtr(start.ToInt64() + plane.StartIndex + (long)y * plane.Stride), row, 0, row.Length);
                            Marshal.Copy(row, 0, new IntPtr(data.Scan0.ToInt64() + (long)y * data.Stride), row.Length);
                        }
                    } finally { result.UnlockBits(data); }
                    return result;
                }
            }
        }
    }
    static SoftwareBitmap Copied(Direct3D11CaptureFrame frame, Stopwatch clock) {
        var copying = SoftwareBitmap.CreateCopyFromSurfaceAsync(frame.Surface, BitmapAlphaMode.Premultiplied);
        while (copying.Status == Windows.Foundation.AsyncStatus.Started) {
            Require(clock.ElapsedMilliseconds < 5000 && !paused);
            Thread.Sleep(2);
        }
        Require(copying.Status == Windows.Foundation.AsyncStatus.Completed);
        return copying.GetResults();
    }
    static void Mask(Bitmap full, Rectangle bounds, List<Rectangle> secrets) {
        using (var g = Graphics.FromImage(full))
            foreach (var place in secrets) {
                // A little wider, so that no edge of a letter shows.
                var box = Rectangle.Inflate(place, 6, 6);
                box.Offset(-bounds.X, -bounds.Y);
                g.FillRectangle(Brushes.Black, box);
            }
    }
    /// The size to send: at most `edge` pixels on the long side and `kilopixels` thousand in all, and never larger than the window.
    internal static Size Fit(Size full, int edge, int kilopixels) {
        double scale = Math.Min(1, Math.Min((double)edge / Math.Max(full.Width, full.Height), Math.Sqrt(kilopixels * 1000.0 / ((double)full.Width * full.Height))));
        return new Size(Math.Max(1, (int)(full.Width * scale)), Math.Max(1, (int)(full.Height * scale)));
    }
    const int MaxPicture = 4000000;
    /// Masks, scales and numbers one picture. The returned size is the one a model's coordinates refer to.
    internal static string Picture(Bitmap full, Rectangle bounds, List<Target> items, List<Rectangle> secrets, int edge, int kilopixels, out Size size) {
        Mask(full, bounds, secrets);
        size = Fit(full.Size, edge, kilopixels);
        for (;;) {
            using (var picture = new Bitmap(size.Width, size.Height, PixelFormat.Format24bppRgb))
            using (var g = Graphics.FromImage(picture))
            using (var stream = new MemoryStream()) {
                g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
                g.DrawImage(full, new Rectangle(Point.Empty, size));
                Marks(g, size, bounds, items);
                picture.Save(stream, ImageFormat.Png);
                if ((stream.Length + 2) / 3 * 4 <= MaxPicture) return Convert.ToBase64String(stream.ToArray());
            }
            size = new Size(size.Width * 4 / 5, size.Height * 4 / 5);
        }
    }
    static void Marks(Graphics g, Size size, Rectangle bounds, List<Target> items) {
        double x = (double)size.Width / bounds.Width, y = (double)size.Height / bounds.Height;
        g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.Default;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.SingleBitPerPixelGridFit;
        using (var font = new Font("Segoe UI", 11, FontStyle.Bold, GraphicsUnit.Pixel))
        using (var back = new SolidBrush(Color.FromArgb(255, 197, 61)))
        using (var line = new Pen(Color.FromArgb(200, 122, 0)))
            for (int i = 0; i < items.Count; i++) {
                var t = items[i];
                var box = new Rectangle((int)((t.x - bounds.X) * x), (int)((t.y - bounds.Y) * y), (int)(t.width * x), (int)(t.height * y));
                if (!box.IntersectsWith(new Rectangle(Point.Empty, size))) continue;
                g.DrawRectangle(line, box);
                string number = (i + 1).ToString();
                int width = 7 * number.Length + 4;
                // Above the control where there is room, so the number doesn't cover what it marks.
                var tag = new Rectangle(Math.Max(0, Math.Min(box.X, size.Width - width)), box.Y >= 13 ? box.Y - 13 : Math.Max(0, box.Y), width, 13);
                g.FillRectangle(back, tag);
                g.DrawString(number, font, Brushes.Black, tag.X, tag.Y - 1);
            }
    }
    static string Places(List<Rectangle> places) {
        var text = new StringBuilder();
        foreach (var place in places) text.Append(place).Append('|');
        return text.ToString();
    }
    static void ReadPicture(int edge, int kilopixels) {
        Require(identified && !semanticOnly);
        identified = false;
        shape = null;
        pictured = true;
        var items = Inspect();
        string before = Fingerprint(items);
        var bounds = WindowBounds(window);
        var secrets = Secrets(window);
        CheckWindow();
        Size size;
        string png;
        using (var full = CaptureWindow(window, bounds)) {
            // Found again after the picture was taken. If anything private moved in between, the picture is thrown away.
            Require(Places(secrets) == Places(Secrets(window)) && bounds == WindowBounds(window));
            png = Picture(full, bounds, items, secrets, edge, kilopixels, out size);
        }
        Require(before == Fingerprint(Inspect()) && !paused);
        snapshot = before;
        Emit(new { app, exe, items = ObservationItems(items), png, view = new { x = bounds.X, y = bounds.Y, width = bounds.Width, height = bounds.Height } }, true);
    }
    /// `read-window EDGE KILOPIXELS`, within the largest size any service takes.
    internal static int[] PictureSize(string line) {
        var match = Regex.Match(line, @"^read-window ([1-9]\d{2,3}) ([1-9]\d{2,3})\z");
        Require(match.Success);
        int edge = Int32.Parse(match.Groups[1].Value), kilopixels = Int32.Parse(match.Groups[2].Value);
        Require(edge >= 640 && edge <= 1920 && kilopixels >= 300 && kilopixels <= 3700);
        return new [] { edge, kilopixels };
    }
}
