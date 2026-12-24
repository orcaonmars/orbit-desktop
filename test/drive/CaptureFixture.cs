using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;

// Captures a window that this program makes itself, outside the visible screen and without taking the focus. It never reads the desktop.
internal static class CaptureFixture {
    [STAThread] public static void Main(string[] args) { Drive.TestCapture(args.Length > 0 ? args[0] : null); }
}
internal sealed class QuietForm : Form {
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x08080080; return p; } }
}
// Windows Server doesn't capture tool windows or owned ones, so this one is neither. It has no taskbar button either.
internal sealed class PlainForm : Form {
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle = p.ExStyle & ~0x40000 | 0x08080000; return p; } }
}
internal static partial class Drive {
    static bool Shows(Bitmap picture, Color color, Rectangle area) {
        for (int y = area.Top; y < area.Bottom; y++)
            for (int x = area.Left; x < area.Right; x++) {
                var c = picture.GetPixel(x, y);
                if (Math.Abs(c.R - color.R) + Math.Abs(c.G - color.G) + Math.Abs(c.B - color.B) < 60) return true;
            }
        return false;
    }
    internal static void TestCapture(string save) {
        Check(SetProcessDpiAwarenessContext(new IntPtr(-4)));
        if (!Windows.Graphics.Capture.GraphicsCaptureSession.IsSupported()) { Console.WriteLine("Skipped: this PC has no window capture."); return; }
        var place = new Point(SystemInformation.VirtualScreen.Right + 200, SystemInformation.VirtualScreen.Bottom + 200);
        Exception failure = null;
        using (var form = new PlainForm { Text = "Orbit capture test", StartPosition = FormStartPosition.Manual, Location = place, ClientSize = new Size(700, 400), BackColor = Color.White, Opacity = 0.99 })
        using (var cover = new QuietForm { StartPosition = FormStartPosition.Manual, Location = place, Size = new Size(500, 500), BackColor = Color.Magenta, ShowInTaskbar = false, TopMost = true }) {
            var secret = new TextBox { UseSystemPasswordChar = true, Text = "secret", BackColor = Color.Red, Location = new Point(40, 40), Width = 250, AccessibleName = "Anything" };
            var card = new TextBox { Text = "1234", BackColor = Color.Blue, Location = new Point(40, 120), Width = 250, AccessibleName = "Card number" };
            var plain = new TextBox { Text = "hello", BackColor = Color.Lime, Location = new Point(40, 200), Width = 250, AccessibleName = "Search" };
            form.Controls.AddRange(new Control[] { plain, card, secret });
            form.Shown += delegate {
                cover.Show();
                new Thread(delegate() {
                    try {
                        Thread.Sleep(500);
                        IntPtr handle = IntPtr.Zero;
                        Rectangle one = Rectangle.Empty, two = Rectangle.Empty, three = Rectangle.Empty;
                        form.Invoke((Action)delegate {
                            foreach (var field in new [] { plain, card, secret }) field.Refresh();
                            handle = form.Handle;
                            one = secret.RectangleToScreen(secret.ClientRectangle);
                            two = card.RectangleToScreen(card.ClientRectangle);
                            three = plain.RectangleToScreen(plain.ClientRectangle);
                        });
                        pid = framePid = Process.GetCurrentProcess().Id;
                        var bounds = WindowBounds(handle);
                        var secrets = Secrets(handle);
                        Check(secrets.Count == 2 && secrets.Exists(r => r.Contains(one)) && secrets.Exists(r => r.Contains(two)));
                        var items = new List<Target> { new Target { kind = "text field", label = "Search", x = three.X, y = three.Y, width = three.Width, height = three.Height } };
                        Thread.Sleep(200);
                        var clock = Stopwatch.StartNew();
                        using (var full = CaptureWindow(handle, bounds)) {
                            long took = clock.ElapsedMilliseconds;
                            var all = new Rectangle(Point.Empty, full.Size);
                            Check(Math.Abs(full.Width - bounds.Width) <= 2 && Math.Abs(full.Height - bounds.Height) <= 2);
                            // The test can only prove something if the colors were there before the masks, and the window on top never was.
                            Check(Shows(full, Color.Red, all) && Shows(full, Color.Blue, all) && Shows(full, Color.Lime, all));
                            Check(!Shows(full, Color.Magenta, all));
                            Size size;
                            string png = Picture(full, bounds, items, secrets, 1920, 3700, out size);
                            using (var stream = new MemoryStream(Convert.FromBase64String(png)))
                            using (var picture = new Bitmap(stream)) {
                                Check(picture.Size == size && size == full.Size);
                                Check(!Shows(picture, Color.Red, all) && !Shows(picture, Color.Blue, all) && Shows(picture, Color.Lime, all));
                                if (save != null) picture.Save(save);
                            }
                            Console.WriteLine("Window capture checks passed: " + size.Width + " x " + size.Height + ", " + took + " ms.");
                        }
                    } catch (Exception error) { failure = error; }
                    form.BeginInvoke((Action)form.Close);
                }) { IsBackground = true }.Start();
            };
            Application.Run(form);
        }
        if (failure != null) throw new InvalidOperationException(failure.ToString());
    }
}
