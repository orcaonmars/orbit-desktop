using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;

// Uses a control the way a screen reader does, so the pointer stays where the person left it.
// Every caller has checked the window, the control and the step's level first.
internal static partial class Drive {
    static T Pattern<T>(AutomationElement element, AutomationPattern pattern) where T : BasePattern {
        object found;
        return element.TryGetCurrentPattern(pattern, out found) ? found as T : null;
    }
    static Action Opens(AutomationElement element) {
        var opens = Pattern<ExpandCollapsePattern>(element, ExpandCollapsePattern.Pattern);
        if (opens == null || opens.Current.ExpandCollapseState == ExpandCollapseState.LeafNode) return null;
        if (opens.Current.ExpandCollapseState == ExpandCollapseState.Expanded) return opens.Collapse;
        return opens.Expand;
    }
    static Action Invokes(AutomationElement element) {
        var press = Pattern<InvokePattern>(element, InvokePattern.Pattern);
        return press == null ? (Action)null : press.Invoke;
    }
    static Action Toggles(AutomationElement element) {
        var toggle = Pattern<TogglePattern>(element, TogglePattern.Pattern);
        return toggle == null ? (Action)null : toggle.Toggle;
    }
    static Action Selects(AutomationElement element) {
        var item = Pattern<SelectionItemPattern>(element, SelectionItemPattern.Pattern);
        return item == null ? (Action)null : item.Select;
    }
    /// What a click on this control does, or null when only the pointer can do it. A document needs the pointer to place the caret.
    internal static Action Native(string kind, AutomationElement element) {
        switch (kind) {
            case "button": return Invokes(element) ?? Toggles(element) ?? Opens(element);
            case "link": return Invokes(element);
            case "menu item": return Opens(element) ?? Invokes(element) ?? Toggles(element);
            case "checkbox": return Toggles(element);
            case "combo box": return Opens(element);
            case "tab": case "radio button": case "list item": case "tree item": return Selects(element);
            case "text field": return element.SetFocus;
            default: return null;
        }
    }
    /// Some programs answer only once a dialog they opened is closed again. The step has run by then, so don't wait for that.
    internal static void Perform(Action action) {
        Exception failure = null;
        // Not disposed: a program that answers late still sets it.
        var done = new ManualResetEventSlim();
        var worker = new Thread(delegate() {
            try { action(); } catch (Exception error) { failure = error; }
            done.Set();
        }) { IsBackground = true };
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
        if (done.Wait(1500)) Require(failure == null);
    }
    /// False when the control has no action of its own, and nothing was done.
    static bool ActNatively(Target t) {
        var element = Hit(t, false);
        var action = Native(t.kind, element);
        if (action == null) return false;
        Ready();
        Require(!paused && GetForegroundWindow() == window);
        Perform(action);
        if (t.kind != "text field") return true;
        // Some fields ignore this. A click is then the only way to focus them.
        for (int i = 0; i < 10; i++) {
            var focused = AutomationElement.FocusedElement;
            if (focused != null && String.Join(",", focused.GetRuntimeId()) == t.identity) return true;
            Thread.Sleep(20);
        }
        return false;
    }

    const int KeyPace = 15;
    /// Fills an empty text field in one go. False when the field has to be typed into, and nothing was changed.
    internal static bool Fill(string kind, AutomationElement element, string text) {
        if (kind != "text field") return false;
        var value = Pattern<ValuePattern>(element, ValuePattern.Pattern);
        // Only whether something is there is looked at, on this PC. Text that is there is never replaced, kept or sent.
        if (value == null || value.Current.IsReadOnly || value.Current.Value.Length != 0) return false;
        Perform(delegate { value.SetValue(text); });
        for (int i = 0; i < 10 && value.Current.Value.Length == 0; i++) Thread.Sleep(20);
        if (value.Current.Value.Length == 0) return false;
        try {
            // Leave the caret behind the text, where typing would have left it.
            var words = Pattern<TextPattern>(element, TextPattern.Pattern);
            if (words != null) {
                var end = words.DocumentRange.Clone();
                end.MoveEndpointByRange(System.Windows.Automation.Text.TextPatternRangeEndpoint.Start, words.DocumentRange,
                    System.Windows.Automation.Text.TextPatternRangeEndpoint.End);
                end.Select();
            }
        } catch (InvalidOperationException) { }
        return true;
    }
    static void TypeText(Target t, string text) {
        var element = Hit(t, true);
        Ready();
        Require(!paused && GetForegroundWindow() == window);
        if (Fill(t.kind, element, text)) return;
        for (int i = 0; i < text.Length; i++) {
            // A pause between letters, which any input or Stop ends at once.
            if (i > 0) Require(!Answer.Wait(KeyPace) && !paused);
            KeyPair(t, 0, text[i], 4);
        }
    }

    // Keys that only change the view, in programs where they are known to do nothing else. In Excel, for one, Ctrl + 0 hides columns.
    static readonly HashSet<string> TabPrograms = new HashSet<string>(Words["tabPrograms"]), ZoomPrograms = new HashSet<string>(Words["zoomPrograms"]);
    internal static ushort[] ViewKeys(string name, string program) {
        string stem = Path.GetFileNameWithoutExtension(program).ToLowerInvariant();
        bool tab = name == "next-tab" || name == "previous-tab";
        Require((tab ? TabPrograms : ZoomPrograms).Contains(stem));
        switch (name) {
            case "next-tab": return new ushort[] { 17, 9 };
            case "previous-tab": return new ushort[] { 17, 16, 9 };
            case "zoom-in": return new ushort[] { 17, 0xBB };
            case "zoom-out": return new ushort[] { 17, 0xBD };
            case "zoom-reset": return new ushort[] { 17, 0x30 };
            default: throw new InvalidOperationException();
        }
    }
    static readonly Dictionary<string, ushort> ChordKeys = new Dictionary<string, ushort> {
        {"Left",37}, {"Right",39}, {"Up",38}, {"Down",40}, {"Home",36}, {"End",35}, {"PageUp",33}, {"PageDown",34},
        {"Tab",9}, {"Enter",13}, {"Delete",46}, {"Backspace",8}, {"Space",32}, {"Escape",27}
    };
    /// The keys of one combination, or null. The same rule as isChord in planner.ts: no Windows key, no other window, no Ctrl with Alt, no pasting, no F8.
    internal static ushort[] Chord(string name) {
        var match = Regex.Match(name, @"^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|F(?:[1-79]|1[0-2])|[A-Z][A-Za-z]+)\z", RegexOptions.CultureInvariant);
        if (!match.Success) return null;
        bool ctrl = match.Groups[1].Success, alt = match.Groups[2].Success, shift = match.Groups[3].Success;
        string key = match.Groups[4].Value;
        bool letter = key.Length == 1, function = !letter && key[0] == 'F';
        ushort code = 0;
        if (letter) code = key[0];
        else if (function) { if (key[1] > '9') return null; code = (ushort)(111 + Int32.Parse(key.Substring(1))); }
        else if (!ChordKeys.TryGetValue(key, out code)) return null;
        if (ctrl && alt || (ctrl || alt) && key == "Escape" || alt && (key == "Tab" || key == "Space") || ctrl && key == "V") return null;
        if (!function && key != "Delete" && key != "Backspace" && key != "Escape"
            && !(ctrl || alt || shift && !letter && key != "Space")) return null;
        var keys = new List<ushort>();
        if (ctrl) keys.Add(17);
        if (alt) keys.Add(18);
        if (shift) keys.Add(16);
        keys.Add(code);
        return keys.ToArray();
    }
    // Arrows, Home, End, Page Up, Page Down and Delete. Without this mark Windows takes them for the number pad, and Shift gets lost.
    static uint Extended(ushort key) { return key >= 33 && key <= 40 || key == 46 ? 1u : 0u; }
    static void PressView(ushort[] keys) {
        var events = new Input[keys.Length * 2];
        for (int i = 0; i < keys.Length; i++) {
            events[i] = new Input { type = 1, key = keys[i], keyFlags = Extended(keys[i]), keyTag = Tag };
            events[events.Length - 1 - i] = new Input { type = 1, key = keys[i], keyFlags = 2 | Extended(keys[i]), keyTag = Tag };
        }
        Ready();
        // In one piece, so no key can stay down.
        Require(!paused && GetForegroundWindow() == window && SendInput((uint)events.Length, events, 40) == events.Length);
    }

    /// Opens one program from the Start menu's own list, by the exact name or program file the person wrote. Without `open` it only says whether there is one.
    static void OpenApp(string name, string command) {
        Require(Regex.IsMatch(name, @"^[\p{L}\p{N} _.()&+-]{1,60}\z"));
        Desktop();
        string id = StartEntry(name, StartMenu());
        if (command == "--find-app") { Emit(new { found = id != null }); return; }
        Require(id != null);
        if (command == "--front-app") {
            var window = GetForegroundWindow(); int owner;
            Require(window != IntPtr.Zero);
            Require(GetWindowThreadProcessId(window, out owner) != 0);
            int pid = ContentProcess(window, owner);
            string exe = Identify(pid)[1];
            using (var process = Process.GetProcessById(pid)) {
                string identity = process.MainModule.FileName;
                if (!Path.IsPathRooted(id)) {
                    var appId = new StringBuilder(512); int length = appId.Capacity;
                    identity = GetApplicationUserModelId(process.Handle, ref length, appId) == 0 ? appId.ToString() : null;
                }
                // The exact Start entry, never the caption or just the most recently focused program.
                Emit(new { exe = GetForegroundWindow() == window && SameOpenedTarget(id, identity) ? exe : "" });
            }
            return;
        }
        Require(command == "--open-app");
        using (Process.Start(new ProcessStartInfo("explorer.exe", "\"shell:AppsFolder\\" + id + "\"") { UseShellExecute = false })) { }
        Emit(new { opened = true });
    }
    [DllImport("kernel32", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int GetApplicationUserModelId(IntPtr process, ref int length, StringBuilder id);
    internal static bool SameOpenedTarget(string expected, string observed) {
        return !String.IsNullOrEmpty(expected) && String.Equals(expected, observed, StringComparison.OrdinalIgnoreCase);
    }
    static List<KeyValuePair<string, string>> StartMenu() {
        var list = new List<KeyValuePair<string, string>>();
        object shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
        object folder = Call(shell, "NameSpace", BindingFlags.InvokeMethod, "shell:AppsFolder");
        object items = Call(folder, "Items", BindingFlags.InvokeMethod);
        int count = Math.Min(2000, (int)Call(items, "Count", BindingFlags.GetProperty));
        for (int i = 0; i < count; i++) {
            object item = Call(items, "Item", BindingFlags.InvokeMethod, i);
            list.Add(new KeyValuePair<string, string>((string)Call(item, "Name", BindingFlags.GetProperty), (string)Call(item, "Path", BindingFlags.GetProperty)));
        }
        return list;
    }
    static object Call(object target, string name, BindingFlags kind, params object[] values) {
        return target.GetType().InvokeMember(name, kind, null, target, values);
    }
    /// The one entry that fits, or null. Web links, documents and the programs Drive always refuses never fit.
    internal static string StartEntry(string name, List<KeyValuePair<string, string>> entries) {
        string wanted = Regex.Replace(name, @"\.exe\z", "", RegexOptions.IgnoreCase), found = null;
        foreach (var entry in entries) {
            string path = entry.Value ?? "", file = path.Substring(path.LastIndexOf('\\') + 1);
            bool program = file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase);
            string stem = program ? file.Substring(0, file.Length - 4) : file;
            if (!String.Equals(entry.Key, wanted, StringComparison.OrdinalIgnoreCase) && !(program && String.Equals(stem, wanted, StringComparison.OrdinalIgnoreCase))) continue;
            // A program file, or a store app such as Microsoft.WindowsCalculator_8wekyb3d8bbwe!App.
            if (path.Length > 400 || !(program && Regex.IsMatch(path, "^[^\"/]+\\z") || Regex.IsMatch(path, @"^[A-Za-z0-9._-]+![A-Za-z0-9._-]+\z"))) return null;
            foreach (string never in Never)
                if (String.Equals(stem, never, StringComparison.OrdinalIgnoreCase) || never.Length > 4 && path.IndexOf(never, StringComparison.OrdinalIgnoreCase) >= 0) return null;
            if (found != null && found != path) return null;
            found = path;
        }
        return found;
    }
}
