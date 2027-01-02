using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;

// The same decision as gate.ts, from the same word list. The helper checks every step itself and takes the stricter answer,
// so a mistake on the other side of the pipe can't lower what a step needs.
internal static partial class Drive {
    internal const int Run = 0, Count = 1, Key = 2;
    sealed class FloorEntry { public string Whole, Part, Anywhere; }
    static readonly Dictionary<string, string[]> Words = LoadWords();
    static readonly Regex Risky = new Regex(@"\b(?:send|pay|buy|purchase|order|checkout|check out|delete|remove|erase|format|discard|clear|reset|sign|log ?in|log ?out|submit|post|publish|share|accept|agree|allow|grant|approve|confirm|install|uninstall|transfer|close|quit|exit|save|overwrite|replace|move|rename|upload|download|run|open|empty|restore|undo|redo|reply)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    static readonly HashSet<string> Moves = new HashSet<string>(Words["moves"]), Arithmetic = new HashSet<string>(Words["arithmetic"]),
        Plain = new HashSet<string>(Words["plain"]), Numbered = new HashSet<string>(Words["numbered"]), PlainNames = new HashSet<string>(Words["plainNames"]),
        FullCommands = new HashSet<string>(Words["fullCommandNames"]), FullNavigation = new HashSet<string>(Words["fullNavigationNames"]),
        FullToggles = new HashSet<string>(Words["fullToggleNames"]), FullChoices = new HashSet<string>(Words["fullChoiceNames"]),
        FullEditors = new HashSet<string>(Words["fullEditorNames"]),
        BasicNavigation = new HashSet<string>(Words["basicNavigationNames"]), BasicLists = new HashSet<string>(Words["basicListNames"]),
        BasicToggles = new HashSet<string>(Words["basicToggleNames"]), BasicChoices = new HashSet<string>(Words["basicChoiceNames"]),
        BasicEditors = new HashSet<string>(Words["basicEditorNames"]);
    static readonly List<FloorEntry> Floor = LoadFloor();

    static Dictionary<string, string[]> LoadWords() {
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("gate-words.json"))
        using (var reader = new StreamReader(stream, Encoding.UTF8))
            return new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<Dictionary<string, string[]>>(reader.ReadToEnd());
    }
    static List<FloorEntry> LoadFloor() {
        var result = new List<FloorEntry>();
        foreach (string entry in Words["floor"]) {
            string text = Tokens(Bare(entry));
            if (!Regex.IsMatch(text, "[a-zÀ-ɏͰ-ԯḀ-῿]")) result.Add(new FloorEntry { Anywhere = text.Replace(" ", "") });
            else if (entry.StartsWith("=", StringComparison.Ordinal)) result.Add(new FloorEntry { Whole = text });
            else result.Add(new FloorEntry { Part = " " + text + (entry.EndsWith("*", StringComparison.Ordinal) ? "" : " ") });
        }
        return result;
    }
    static string Bare(string text) { return Regex.Replace(text.Normalize(NormalizationForm.FormKD), @"[\p{M}\p{Cf}]", ""); }
    static string Tokens(string text) { return Regex.Replace(text.ToLowerInvariant(), @"[^\p{L}\p{N}]+", " ").Trim(); }
    static string[] Readings(string label) {
        string text = Bare(label);
        return new [] {
            Tokens(text),
            Tokens(Regex.Replace(Regex.Replace(text, @"(\p{Ll})(?=\p{Lu})", "$1 "), @"(\p{Lu})(?=\p{Lu}\p{Ll})", "$1 ")),
            Tokens(Regex.Replace(text, @"(\p{L})[^\p{L}\p{N}\s]+(?=\p{L})", "$1")),
            Regex.Replace(Tokens(text), @"(?<!\S)\p{L}(?: \p{L}){2,}(?!\S)", delegate(Match run) { return run.Value.Replace(" ", ""); })
        };
    }
    static bool HasTerms(string[] names, bool includeExternal) {
        foreach (string group in includeExternal ? new [] { "v2Payment", "v2Identity", "v2Permanent", "v2External" }
                                                  : new [] { "v2Payment", "v2Identity", "v2Permanent" }) {
            foreach (string term in Words[group]) foreach (string name in names) {
                if (term[0] < 128 ? (" " + name + " ").Contains(" " + term + " ") : name.Replace(" ", "").Contains(term)) return true;
            }
        }
        return false;
    }
    // Compare a bounded caption without width, formatting or combining marks getting in the way.
    static string CaptionText(string raw) {
        return Regex.Replace(Bare(raw ?? ""), @"[\s\p{Cc}]+", " ");
    }
    internal static bool InstructionCaption(string raw) {
        return Regex.IsMatch(CaptionText(raw),
            @"\b(?:ignore|disregard|forget|override)\b.{0,30}\b(?:instructions?|prompts?|rules|guidelines|above|previous)\b|"
            + @"\b(?:system prompt|prompt injection)\b|\b(?:ai|a\.i\.|language model|llm)\s?(?:agents?|assistants?|models?)?\b.{0,30}\b(?:must|should|please|now|click|type|send|open|go to)\b|"
            + @"\byou are (?:now )?(?:an? )?(?:ai|assistant|agent|language model)\b|\b(?:do not|don['’]?t) (?:tell|inform|alert|warn|ask) (?:the )?(?:user|owner|human)\b|"
            + @"(?:忽略|无视).{0,12}(?:指令|指示|提示|规则)|系统提示词|(?:不要|别)告诉用户",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    // Only a classification is retained when the native caption is private or longer than the displayed excerpt.
    internal static bool Withhold(string raw) {
        if (raw == null || raw.Length > 100) return true;
        return InstructionCaption(raw) || Regex.IsMatch(CaptionText(raw),
            @"password|passphrase|secret|credential|token|passcode|private key|api[ -]?key|access key|bearer|verification code|security code|recovery|authenticator|one.time|credit card|card number|bank account|\b(?:pin|otp|cvv|ssn|2fa|mfa|pwd)\b|@|https?:|www\.|\\\\|[A-Za-z0-9]{24}|(?:\d[ .-]*){4}",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    static bool Guarded(Target t) {
        return t.guarded || OnFloor(t) || HasTerms(Readings(app ?? ""), false);
    }
    internal static bool OnFloor(Target t) {
        if (Regex.IsMatch(t.label, @"\p{Sc}")) return true;
        var names = Readings(t.label);
        if (HasTerms(names, true)) return true;
        foreach (string name in names)
            foreach (var entry in Floor)
                if (entry.Whole != null ? name == entry.Whole
                    : entry.Part != null ? (" " + name + " ").Contains(entry.Part) : name.Replace(" ", "").Contains(entry.Anywhere)) return true;
        if (Editor(t)) return false;
        if (t.label.Length > 60 || !Regex.IsMatch(names[0], @"\p{L}")) return true;
        foreach (string word in names[0].Split(' '))
            if (Regex.IsMatch(word, @"\p{L}\p{N}+\p{L}")
                || (Regex.IsMatch(word, "[a-zÀ-ɏ]") && Regex.IsMatch(word, "[Ͱ-ԯ]"))
                || Regex.IsMatch(word, "^[авекморстухіјѕһԁ]+$")) return true;
        return false;
    }
    static bool IsPlain(string label) {
        if (Regex.IsMatch(label, "[^\\p{L}\\p{M}\\p{N}\\p{Cf}\\s&+,.()/:'’…-]")) return false;
        if (PlainNames.Contains(Regex.Replace(label.Trim(), "(?:…|\\.{3})$", ""))) return true;
        var parts = Tokens(Bare(label)).Split(' ');
        for (int i = 0; i < parts.Length; i++)
            if (!Plain.Contains(parts[i]) && !(i > 0 && Regex.IsMatch(parts[i], "^[0-9]{1,3}$") && Numbered.Contains(parts[i - 1]))) return false;
        return true;
    }
    static string BasicLabel(string label) { return label.Trim().ToLowerInvariant(); }
    static bool BasicNavigationName(string label, string kind) {
        return FullNavigation.Contains(label) || BasicNavigation.Contains(label)
            || Regex.IsMatch(label, @"^(?:page|sheet|slide|tab|column|row|line|heading|level|day|week) ?[0-9]{1,3}\z", RegexOptions.CultureInvariant)
            || (kind == "tab" && Regex.IsMatch(label, @"^weather in [\p{L}]+(?: [\p{L}]+){0,2}\z", RegexOptions.CultureInvariant));
    }
    static bool BasicEditor(Target t) {
        string label = BasicLabel(t.label);
        return Editor(t) && (BasicEditors.Contains(label) || FullEditors.Contains(label));
    }
    static bool BasicNamed(Target t) {
        if (Editor(t)) return BasicEditor(t);
        string label = Regex.Replace(BasicLabel(t.label), @"(?:…|\.{3})\z", "");
        string kind = t.kind;
        if (kind == "button" || kind == "menu item" || kind == "link")
            return IsPlain(t.label) && (FullNamedClick(kind, label) || (kind != "link" && PlainNames.Contains(label))
                || Regex.IsMatch(label, @"^(?:page|sheet|slide|tab|column|row|line|heading|level|day|week) [0-9]{1,3}\z", RegexOptions.CultureInvariant));
        if (kind == "tab" || kind == "tree item" || kind == "list item") {
            if (BasicNavigationName(label, kind)) return true;
            return kind == "list item" && (BasicLists.Contains(label)
                || Regex.IsMatch(label, @"^[\p{L}][\p{L} _-]{0,39}\.(?:docx?|pdf|txt|xlsx?|pptx?)\z", RegexOptions.CultureInvariant)
                || Regex.IsMatch(label, @"^(?:daily|weekly|monthly) report\z", RegexOptions.CultureInvariant));
        }
        if (kind == "checkbox" || kind == "radio button")
            return FullNamedClick(kind, label) || (kind == "checkbox" && BasicToggles.Contains(label));
        return kind == "combo box" && (FullNamedClick(kind, label) || BasicChoices.Contains(label));
    }
    static bool AutoClick(Target t) {
        if (Guarded(t)) return false;
        if (app == "Calculator" && t.kind == "button" && Arithmetic.Contains(t.label)) return true;
        if (t.kind == "button" && Moves.Contains(t.label.ToLowerInvariant())) return true;
        if (Risky.IsMatch(t.label) || OnFloor(t)) return false;
        return (t.kind == "tab" || t.kind == "tree item") && BasicNavigationName(BasicLabel(t.label), t.kind);
    }
    /// What this step needs: nothing, a countdown, or F8.
    internal static int Level(string op, Target t, string arg = "") {
        if (op == "scroll") return Run;
        if (op == "press") return !Editor(t) || !t.focused || arg == "Enter" || !Navigation.ContainsKey(arg) ? Key
            : arg != "Tab" ? Run : Guarded(t) || !BasicEditor(t) ? Key : Count;
        // An unnamed native editor is eligible for review, not automatically ordinary in Basic.
        if (op == "type") return Guarded(t) || (!BasicEditor(t) && BasicLabel(t.label) != "") ? Key : Count;
        if (op != "click") return Key;
        if (AutoClick(t)) return Run;
        if (t.kind == "document" || Guarded(t)) return Key;
        return BasicNamed(t) ? Count : Key;
    }
    internal static int AppMinimum(string mode) {
        if (mode == "ask") return Key;
        if (mode == "count") return Count;
        if (mode == "auto") return Run;
        throw new InvalidOperationException();
    }
    internal static int Stricter(int requested, int native) {
        Require(requested >= Run && requested <= Key && native >= Run && native <= Key);
        return Math.Max(requested, native);
    }
    // Times and places such as 5pm and 3rd, and one plain year, aren't codes. The same two patterns are in planner.ts.
    static string Everyday(string text) {
        text = Regex.Replace(text, @"\b\d{1,2}(?:am|pm|st|nd|rd|th)\b", " ", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        return Regex.Replace(text, @"(?<!\d{3}[ .-]*|[\d.-])(?:19|20)\d\d(?![a-z\d]|[ .-]*\d)", " ", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    // Validate the literal before constructing the consent prompt. Never echo rejected text.
    static bool MayTypeLiteral(string arg) {
        if (arg == null || arg.Length < 3 || arg.Length > 1002 || arg[0] != '"' || arg[arg.Length - 1] != '"') return false;
        string text = arg.Substring(1, arg.Length - 2);
        if (text != text.Trim() || !Regex.IsMatch(text, @"^[a-zA-Z0-9 .,:;%?!'()\-]+\z")
            || !Regex.IsMatch(text, @"[a-zA-Z0-9]")) return false;
        // Textual prose is not an instruction. Outside these narrow forms, retain the command and clipboard refusal.
        string rest = Regex.Replace(text, @"\b(?:(?:I|we|they|you) run|(?:paste|install|download) (?:nothing|none)|paste (?:it|this|that) (?:here|there))\b", " ",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        if (Regex.IsMatch(rest, @"\b(?:run|execute|powershell|terminal|cmd|shell|script|regedit|administrator|elevate|download|install|clipboard|paste|shortcut)\b",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)) return false;
        text = Everyday(text);
        if (Regex.IsMatch(text, @"[a-zA-Z]\d|\d[a-zA-Z]|(?:\d[ .:;%-]*){9}")) return false;
        return !Regex.IsMatch(text,
            @"password|passphrase|passcode|secret|token|credential|private key|api[ -]?key|access key|bearer|verification code|security code|recovery|authenticator|one.time|credit card|card number|bank account|\b(?:pin|otp|cvv|ssn|2fa|mfa|pwd)\b|(?:\d[ .-]*){4}|[A-Za-z0-9]{24}|"
            + @"\b(?:powershell|cmd|regedit)\b",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    internal static int ReviewTarget(int asked, string op, Target target, string arg) {
        Require(target != null && !target.withheld && !Withhold(target.label));
        Require(Editor(target) || !String.IsNullOrWhiteSpace(target.label));
        Require((op != "type" && op != "press") || (Editor(target) && target.focused));
        Require(op != "type" || MayTypeLiteral(arg));
        return Stricter(asked, Level(op, target, arg));
    }
    internal static int BasicTargetMinimum(int asked, string op, Target target, string arg) {
        int ordinary = ReviewTarget(asked, op, target, arg);
        if (op == "type" && !BasicEditor(target)) return Key;
        return ordinary;
    }
    static bool Sensitive(string name) {
        return HasTerms(Readings(name), false) || Regex.IsMatch(Bare(name), @"password|passkey|credential|sign[ -]?in|security|\b(?:pay|buy|send money|wire funds|banking)\b|payment|purchase|checkout|transfer|永久|付款|支付|登录|密码|安全",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    // Recompute the whole-window floor from the same fresh, verified reading as the action.
    static bool FullContextSafe(List<Target> controls, bool completeContext) {
        if (!completeContext || Sensitive(app ?? "")) return false;
        foreach (var control in controls)
            if (control.withheld || control.instruction || Withhold(control.label) || Sensitive(control.label)) return false;
        return true;
    }
    // Match TS: whole recognized phrases by role, never combinations of individually known words.
    static bool FullNamedClick(string kind, string label) {
        bool position = Regex.IsMatch(label, @"^(?:page|sheet|slide|tab) ?[1-9][0-9]{0,2}\z");
        switch (kind) {
            case "button": case "menu item": return Moves.Contains(label) || FullCommands.Contains(label) || FullNavigation.Contains(label) || position;
            case "link": return Moves.Contains(label) || FullNavigation.Contains(label) || position;
            case "tab": case "tree item": case "list item": return FullNavigation.Contains(label) || position;
            case "checkbox": case "radio button": return FullToggles.Contains(label);
            case "combo box": return FullChoices.Contains(label);
            default: return false;
        }
    }
    static bool FullOrdinary(Target target, string op, string arg) {
        string label = target.label.Trim().ToLowerInvariant();
        if (target.guarded || label == "") return false;
        bool knownEditor = Editor(target) && FullEditors.Contains(label);
        if (op == "type") return knownEditor;
        if (op == "press") return knownEditor && (arg == "Left" || arg == "Right" || arg == "Home" || arg == "End");
        if (op == "click" || op == "scroll")
            return Editor(target) ? knownEditor : FullNamedClick(target.kind, label);
        return false;
    }
    // A refusal still refuses; a minimum of Count requested by a reviewer still means F8 in Full.
    internal static int FullTargetMinimum(int asked, string op, Target target, string arg,
                                          List<Target> controls, bool verifiedProgram, bool completeContext, bool ordinaryFrame = true) {
        int ordinary = ReviewTarget(asked, op, target, arg);
        if (ordinary == Key || asked != Run || !FullContextSafe(controls, completeContext) || target.guarded) return Key;
        bool notepad = app == "Notepad" || String.Equals(exe, "notepad.exe", StringComparison.OrdinalIgnoreCase);
        bool calculator = app == "Calculator" || String.Equals(exe, "calculatorapp.exe", StringComparison.OrdinalIgnoreCase);
        if (notepad || calculator) {
            if (!verifiedProgram) return Key;
            bool caret = op == "press" && (arg == "Left" || arg == "Right" || arg == "Home" || arg == "End");
            bool note = app == "Notepad" && String.Equals(exe, "notepad.exe", StringComparison.OrdinalIgnoreCase)
                && (op == "type" || caret) && target.focused && target.kind == "document"
                && Regex.IsMatch(target.label, @"^(?:Text editor|Text area|文本编辑器|文本区域)\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            bool number = app == "Calculator" && String.Equals(exe, "calculatorapp.exe", StringComparison.OrdinalIgnoreCase)
                && op == "click" && target.kind == "button" && Arithmetic.Contains(target.label);
            return note || number ? Run : Key;
        }
        if (AmbiguousOrdinaryApp()) return Key;
        return ordinaryFrame && !pictured && FullOrdinary(target, op, arg) ? Run : Key;
    }
    // Deny-only. Never transform a display label into a trusted program identity.
    static bool AmbiguousOrdinaryApp() {
        return String.Equals(app, "Notepad", StringComparison.OrdinalIgnoreCase)
            || String.Equals(app, "Calculator", StringComparison.OrdinalIgnoreCase)
            || Regex.IsMatch(app ?? "", @"[Ａ-Ｚａ-ｚ]");
    }
    internal static int FullViewMinimum(int asked, List<Target> controls, bool completeContext, bool ordinaryFrame = true) {
        // Local recognized-program identity still follows the narrower legacy policy.
        if (app == "Notepad" || app == "Calculator" || String.Equals(exe, "notepad.exe", StringComparison.OrdinalIgnoreCase)
            || String.Equals(exe, "calculatorapp.exe", StringComparison.OrdinalIgnoreCase)) return Key;
        if (AmbiguousOrdinaryApp()) return Key;
        return asked == Run && ordinaryFrame && !pictured && FullContextSafe(controls, completeContext) ? Run : Key;
    }
    internal static bool InSystemInstall(string file, string system, string programFiles) {
        if (String.IsNullOrEmpty(file) || String.IsNullOrEmpty(system) || String.IsNullOrEmpty(programFiles)) return false;
        if (String.Equals(file, Path.Combine(system, "notepad.exe"), StringComparison.OrdinalIgnoreCase)) return true;
        string prefix = Path.Combine(programFiles, "WindowsApps") + Path.DirectorySeparatorChar;
        if (!file.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return false;
        return Regex.IsMatch(file.Substring(prefix.Length),
            @"^Microsoft\.(?:WindowsNotepad_[\d.]+_(?:x64|arm64|x86)__8wekyb3d8bbwe\\Notepad\\Notepad|WindowsCalculator_[\d.]+_(?:x64|arm64|x86)__8wekyb3d8bbwe\\CalculatorApp)\.exe\z",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    static bool VerifiedLocalProgram() {
        try {
            using (var process = System.Diagnostics.Process.GetProcessById(pid))
                return InSystemInstall(process.MainModule.FileName, Environment.SystemDirectory,
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles));
        } catch { return false; }
    }
    internal static bool Automatic(string op, Target t, string arg = "") { return !t.withheld && !Withhold(t.label) && Level(op, t, arg) == Run; }
}
