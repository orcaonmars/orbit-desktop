using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

// Uses the controls of a window that this program makes itself, outside the visible screen. It sends no keys and never moves the pointer.
internal static class ActFixture {
    [STAThread] public static void Main() { Drive.TestActions(); }
}
internal static partial class Drive {
    static AutomationElement Named(AutomationElement root, string name) {
        for (int i = 0; i < 50; i++) {
            var found = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.NameProperty, name));
            if (found != null) return found;
            Thread.Sleep(20);
        }
        throw new InvalidOperationException(name);
    }
    static readonly List<long> Times = new List<long>();
    static void Use(string kind, AutomationElement element) {
        var clock = Stopwatch.StartNew();
        var action = Native(kind, element);
        Check(action != null);
        Perform(action);
        Times.Add(clock.ElapsedMilliseconds);
    }
    static KeyValuePair<string, string> Entry(string name, string path) { return new KeyValuePair<string, string>(name, path); }
    static void TestLists() {
        Check(String.Join(",", ViewKeys("next-tab", "chrome.exe")) == "17,9" && String.Join(",", ViewKeys("zoom-out", "Notepad.exe")) == "17,189");
        foreach (var bad in new [] { new [] { "zoom-reset", "EXCEL.EXE" }, new [] { "next-tab", "EXCEL.EXE" }, new [] { "zoom-in", "explorer.exe" }, new [] { "close-tab", "chrome.exe" } })
            CheckRefused(delegate { ViewKeys(bad[0], bad[1]); });
        var menu = new List<KeyValuePair<string, string>> {
            Entry("Calculator", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"), Entry("Google Chrome", @"C:\Program Files\Google\Chrome\Application\chrome.exe"),
            Entry("Terminal", "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App"), Entry("Command Prompt", @"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\cmd.exe"),
            Entry("Shell", @"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe"), Entry("Help", "https://example.invalid/help"),
            Entry("Manual", @"C:\Program Files\Tool\manual.pdf"), Entry("Twice", @"C:\one\twice.exe"), Entry("Twice", @"C:\two\twice.exe") };
        Check(SameOpenedTarget(@"C:\Apps\Editor.exe", @"c:\apps\EDITOR.EXE"));
        Check(!SameOpenedTarget(@"C:\Apps\Editor.exe", @"C:\Other\Editor.exe"));
        Check(!SameOpenedTarget("Package!Editor", "Package!Other") && !SameOpenedTarget("Package!Editor", null));
        Check(StartEntry("calculator", menu) == "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App");
        Check(StartEntry("chrome.exe", menu) == menu[1].Value && StartEntry("Google Chrome", menu) == menu[1].Value);
        foreach (string name in new [] { "Calc", "Terminal", "Command Prompt", "cmd.exe", "Shell", "Help", "Manual", "Twice", "Missing" }) Check(StartEntry(name, menu) == null);
        // The real list is only read here. Nothing is opened.
        Check(StartMenu().Count > 0);
    }
    static void CheckRefused(Action action) {
        try { action(); } catch (InvalidOperationException) { return; }
        throw new InvalidOperationException("Expected a refusal.");
    }
    internal static void TestActions() {
        Check(SetProcessDpiAwarenessContext(new IntPtr(-4)));
        TestLists();
        Exception failure = null;
        var place = new Point(SystemInformation.VirtualScreen.Right + 200, SystemInformation.VirtualScreen.Bottom + 200);
        using (var form = new QuietForm { Text = "Pagoda action test", StartPosition = FormStartPosition.Manual, Location = place, ClientSize = new Size(600, 400), ShowInTaskbar = false }) {
            int pressed = 0;
            var button = new Button { Text = "Next page", Location = new Point(10, 10), Width = 120 };
            button.Click += delegate { pressed++; };
            var slow = new Button { Text = "Slow page", Location = new Point(150, 10), Width = 120 };
            slow.Click += delegate { pressed += 10; Thread.Sleep(2500); };
            var check = new CheckBox { Text = "Word wrap", Location = new Point(10, 50), Width = 200 };
            var radio = new RadioButton { Text = "Landscape", Location = new Point(10, 80), Width = 200 };
            var combo = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, AccessibleName = "Paper size", Location = new Point(10, 110), Width = 200 };
            combo.Items.AddRange(new object[] { "A4", "Letter" });
            var list = new ListBox { AccessibleName = "Chapters", Location = new Point(10, 150), Size = new Size(200, 80) };
            list.Items.AddRange(new object[] { "First chapter", "Second chapter" });
            var tabs = new TabControl { Location = new Point(250, 50), Size = new Size(300, 150) };
            tabs.TabPages.Add("Home view");
            tabs.TabPages.Add("Layout view");
            var empty = new TextBox { AccessibleName = "Search", Location = new Point(10, 250), Width = 200 };
            var full = new TextBox { AccessibleName = "Notes", Text = "keep this", Location = new Point(10, 280), Width = 200 };
            var fixedText = new TextBox { AccessibleName = "Result", ReadOnly = true, Location = new Point(10, 310), Width = 200 };
            form.Controls.AddRange(new Control[] { button, slow, check, radio, combo, list, tabs, empty, full, fixedText });
            form.Shown += delegate {
                new Thread(delegate() {
                    try {
                        IntPtr handle = IntPtr.Zero;
                        form.Invoke((Action)delegate { handle = form.Handle; });
                        var root = AutomationElement.FromHandle(handle);
                        Point before, after;
                        Check(GetCursorPos(out before));
                        // Everything is looked up first, so the times below are those of the actions alone.
                        var controls = new Dictionary<string, AutomationElement>();
                        foreach (string name in new [] { "Next page", "Word wrap", "Landscape", "Paper size", "Second chapter", "Layout view", "Search", "Notes", "Result", "Slow page" })
                            controls[name] = Named(root, name);
                        Use("button", controls["Next page"]);
                        Use("checkbox", controls["Word wrap"]);
                        Use("radio button", controls["Landscape"]);
                        Use("list item", controls["Second chapter"]);
                        Use("tab", controls["Layout view"]);
                        form.Invoke((Action)delegate {
                            Check(pressed == 1 && check.Checked && radio.Checked && list.SelectedIndex == 1 && tabs.SelectedIndex == 1);
                        });
                        Use("combo box", controls["Paper size"]);
                        form.Invoke((Action)delegate { Check(combo.DroppedDown); });
                        Use("combo box", controls["Paper size"]);
                        form.Invoke((Action)delegate { Check(!combo.DroppedDown); });
                        Check(Native("document", controls["Notes"]) == null && Native("checkbox", controls["Next page"]) == null);
                        // An empty field is filled at once. Text that is already there, or that can't change, is left for the keyboard.
                        Check(Fill("text field", controls["Search"], "blue boats"));
                        Check(!Fill("text field", controls["Notes"], "x") && !Fill("text field", controls["Result"], "x") && !Fill("document", controls["Search"], "x"));
                        form.Invoke((Action)delegate { Check(empty.Text == "blue boats" && full.Text == "keep this" && fixedText.Text == ""); });
                        // A program that answers late doesn't hold Drive up for longer than this.
                        var clock = Stopwatch.StartNew();
                        Perform(Native("button", controls["Slow page"]));
                        Check(clock.ElapsedMilliseconds < 2200);
                        form.Invoke((Action)delegate { Check(pressed == 11); });
                        Check(GetCursorPos(out after));
                        // The person may be using this PC, so a pointer that moved proves nothing. Drive has no call here that moves it.
                        string pointer = before == after ? "the pointer stayed" : "someone moved the pointer";
                        Times.Sort();
                        Check(Times[Times.Count / 2] < 50);
                        Console.WriteLine("Control action checks passed: median " + Times[Times.Count / 2] + " ms, slowest " + Times[Times.Count - 1] + " ms, " + pointer + ".");
                    } catch (Exception error) { failure = error; }
                    form.BeginInvoke((Action)form.Close);
                }) { IsBackground = true }.Start();
            };
            Application.Run(form);
        }
        if (failure != null) throw new InvalidOperationException(failure.ToString());
    }
}
