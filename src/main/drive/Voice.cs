using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Speech.AudioFormat;
using System.Speech.Recognition;
using System.Speech.Synthesis;
using System.Collections.Generic;
using System.Threading;

internal static partial class Drive {
    [StructLayout(LayoutKind.Sequential, Pack = 2)]
    struct WaveFormat {
        public ushort encoding, channels;
        public uint rate, bytesPerSecond;
        public ushort alignment, bits, extra;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct WaveHeader {
        public IntPtr data;
        public uint length, recorded;
        public IntPtr user;
        public uint flags, loops;
        public IntPtr next, reserved;
    }
    [DllImport("winmm")] static extern uint waveInOpen(out IntPtr device, uint index, ref WaveFormat format,
        IntPtr callback, IntPtr instance, uint flags);
    [DllImport("winmm")] static extern uint waveInPrepareHeader(IntPtr device, IntPtr header, uint size);
    [DllImport("winmm")] static extern uint waveInAddBuffer(IntPtr device, IntPtr header, uint size);
    [DllImport("winmm")] static extern uint waveInStart(IntPtr device);
    [DllImport("winmm")] static extern uint waveInReset(IntPtr device);
    [DllImport("winmm")] static extern uint waveInUnprepareHeader(IntPtr device, IntPtr header, uint size);
    [DllImport("winmm")] static extern uint waveInClose(IntPtr device);

    // Stop the device at release, before recognition. The driver writes into a
    // single pinned buffer that cannot grow past twelve seconds of mono PCM.
    static int Record(byte[] pcm) {
        var format = new WaveFormat { encoding = 1, channels = 1, rate = 16000,
            bytesPerSecond = 32000, alignment = 2, bits = 16 };
        uint size = (uint)Marshal.SizeOf(typeof(WaveHeader));
        var samples = GCHandle.Alloc(pcm, GCHandleType.Pinned);
        var header = new [] { new WaveHeader { data = samples.AddrOfPinnedObject(), length = (uint)pcm.Length } };
        var handle = GCHandle.Alloc(header, GCHandleType.Pinned);
        IntPtr address = handle.AddrOfPinnedObject(), device;
        try {
            Desktop();
            Require(waveInOpen(out device, UInt32.MaxValue, ref format, IntPtr.Zero, IntPtr.Zero, 0) == 0);
            bool prepared = false;
            try {
                prepared = waveInPrepareHeader(device, address, size) == 0;
                Require(prepared && waveInAddBuffer(device, address, size) == 0);
                Desktop();
                Require(waveInStart(device) == 0);
                Emit(new { listening = true });
                Require(Console.ReadLine() == "release");
            } finally {
                if (waveInReset(device) != 0) Environment.Exit(1);
                if (prepared && waveInUnprepareHeader(device, address, size) != 0) Environment.Exit(1);
                Require(waveInClose(device) == 0);
            }
            int length = checked((int)header[0].recorded);
            Require(length > 0 && length < pcm.Length && length % 2 == 0);
            return length;
        } finally { handle.Free(); samples.Free(); }
    }

    // Only an accepted single utterance is eligible for local review.
    // No file-backed input, raw microphone stream or recognition log.
    static void SpeechLanguages() {
        Require(Console.IsOutputRedirected);
        var cultures = new System.Collections.Generic.SortedSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in SpeechRecognitionEngine.InstalledRecognizers()) {
            if (item.Culture.Name.Length > 0) cultures.Add(item.Culture.Name);
        }
        Emit(new { languages = cultures });
    }

    static SpeechSynthesizer guideSpeaker;

    internal static string GuideSpeechText(List<Target> targets) {
        Require(targets.Count > 0 && targets.Count <= 3);
        var steps = new List<string>();
        for (int i = 0; i < targets.Count; i++) {
            string name = Label(targets[i].label);
            if (name.Length > 48) name = name.Substring(0, 48);
            steps.Add((i + 1).ToString() + ". " + name);
        }
        return String.Join(". ", steps);
    }

    static bool SpeakGuide(List<Target> targets) {
        try {
            guideSpeaker = new SpeechSynthesizer();
            guideSpeaker.SetOutputToDefaultAudioDevice();
            guideSpeaker.SpeakAsync(GuideSpeechText(targets));
            return true;
        } catch { ClearGuideVoice(); return false; }
    }

    static void ClearGuideVoice() {
        var voice = guideSpeaker;
        guideSpeaker = null;
        if (voice != null) ThreadPool.QueueUserWorkItem(delegate {
            try { voice.SpeakAsyncCancelAll(); voice.Dispose(); } catch { }
        });
    }

    static SpeechRecognitionEngine SpeechEngine(string language) {
        if (language == "") return new SpeechRecognitionEngine();
        Require(language.Length <= 24);
        foreach (var item in SpeechRecognitionEngine.InstalledRecognizers())
            if (String.Equals(item.Culture.Name, language, StringComparison.OrdinalIgnoreCase))
                return new SpeechRecognitionEngine(item);
        throw new InvalidOperationException();
    }

    // "Stop" said aloud during a session. Only these words are in the grammar, so nothing else can be recognized,
    // and no audio or text leaves this process. A wrong match can only stop.
    static SpeechRecognitionEngine stopEngine;
    internal static string[] StopWords(string culture) {
        if (culture.StartsWith("en", StringComparison.OrdinalIgnoreCase)) return new [] { "stop", "stop orbit", "orbit stop" };
        if (culture.StartsWith("zh", StringComparison.OrdinalIgnoreCase)) return new [] { "停止", "停下" };
        return null;
    }
    internal static SpeechRecognitionEngine StopEngine() {
        RecognizerInfo best = null;
        foreach (var item in SpeechRecognitionEngine.InstalledRecognizers()) {
            if (StopWords(item.Culture.Name) == null) continue;
            if (best == null || item.Culture.Name.StartsWith(chinese ? "zh" : "en", StringComparison.OrdinalIgnoreCase)) best = item;
        }
        if (best == null) return null;
        var engine = new SpeechRecognitionEngine(best);
        engine.LoadGrammar(new Grammar(new GrammarBuilder(new Choices(StopWords(best.Culture.Name))) { Culture = best.Culture }));
        return engine;
    }
    static bool ListenForStop() {
        try {
            stopEngine = StopEngine();
            if (stopEngine == null) return false;
            stopEngine.SetInputToDefaultAudioDevice();
            stopEngine.SpeechRecognized += delegate(object sender, SpeechRecognizedEventArgs args) {
                if (args.Result.Confidence >= 0.6) Environment.Exit(0);
            };
            // Windows can take the microphone away. Then the promise is broken, so the session ends as well.
            stopEngine.RecognizeCompleted += delegate { Environment.Exit(0); };
            stopEngine.RecognizeAsync(RecognizeMode.Multiple);
            return true;
        } catch { return false; }
    }

    static void Talk(bool local, string language) {
        Require(Console.IsInputRedirected && Console.IsOutputRedirected);
        Require(!new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator));
        Desktop();
        using (var recognizer = SpeechEngine(language))
        using (var done = new ManualResetEventSlim()) {
            recognizer.LoadGrammar(new DictationGrammar());
            RecognitionResult result = null;
            int accepted = 0;
            bool rejected = false;
            recognizer.SpeechRecognized += delegate(object sender, SpeechRecognizedEventArgs args) {
                result = args.Result;
                accepted++;
            };
            recognizer.SpeechRecognitionRejected += delegate { rejected = true; };
            recognizer.RecognizeCompleted += delegate(object sender, RecognizeCompletedEventArgs args) {
                if (args.Error != null || args.Cancelled) rejected = true;
                done.Set();
            };
            Emit(new { ready = true });
            Require(Console.ReadLine() == "hold");
            var pcm = new byte[32000 * 12];
            try {
                int length;
                using (var guard = new Timer(delegate {
                    try { Desktop(); } catch { Environment.Exit(1); }
                }, null, 100, 100))
                using (var limit = new Timer(delegate { Environment.Exit(1); }, null, 12000, Timeout.Infinite))
                    length = Record(pcm);
                using (var source = new MemoryStream(pcm, 0, length, false)) {
                    recognizer.SetInputToAudioStream(source,
                        new SpeechAudioFormatInfo(16000, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
                    recognizer.RecognizeAsync(RecognizeMode.Multiple);
                    Require(done.Wait(5000));
                    recognizer.SetInputToNull();
                }
            } finally { Array.Clear(pcm, 0, pcm.Length); }
            Desktop();
            Require(!rejected && accepted == 1 && result != null && result.Audio != null
                && result.Confidence >= 0.65 && result.Text.Length <= 240
                && result.Audio.Duration.TotalSeconds <= 12);
            if (local) {
                // The local utterance leaves this process as text only.
                Emit(new { text = result.Text });
                return;
            }
            using (var audio = new MemoryStream()) {
                result.Audio.WriteToWaveStream(audio);
                Require(audio.Length > 44 && audio.Length <= 768000);
                Emit(new { text = result.Text, wav = Convert.ToBase64String(audio.GetBuffer(), 0, (int)audio.Length) });
                Array.Clear(audio.GetBuffer(), 0, (int)audio.Length);
            }
        }
    }
}
