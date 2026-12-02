// Writes a ReBuzz .bmxml from a JSON description, through the same classes, XmlSerializer and writer
// settings ReBuzz's BMXMLFile.Save uses, then reads it back the way BMXMLFile.Load does and walks
// every access the loader makes that would throw on a missing element.
//
//   dotnet run -- song.json out.bmxml
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Xml;
using System.Xml.Serialization;
using ReBuzz.FileOps;

static class Program
{
    static int Main(string[] args)
    {
        var options = new JsonSerializerOptions { IncludeFields = true };
        options.Converters.Add(new JsonStringEnumConverter());
        var song = JsonSerializer.Deserialize<BMXMLSong>(File.ReadAllText(args[0]), options);

        // BMXMLFile.Save XML-encodes these names, and Load decodes them
        foreach (var m in song.Machines)
        {
            m.Name = XmlConvert.EncodeName(m.Name);
            if (m.EditorMachine != null) m.EditorMachine = XmlConvert.EncodeName(m.EditorMachine);
            foreach (var g in m.ParameterGroups)
                foreach (var p in g.Parameters)
                {
                    p.Name = XmlConvert.EncodeName(p.Name);
                    p.Description = XmlConvert.EncodeName(p.Description);
                }
        }
        foreach (var s in song.Sequences) s.Machine = XmlConvert.EncodeName(s.Machine);
        foreach (var c in song.MachineConnections)
        {
            c.Source = XmlConvert.EncodeName(c.Source);
            c.Destination = XmlConvert.EncodeName(c.Destination);
        }

        // As BMXMLFile.Save(string path, object obj)
        using (var output = new FileStream(args[1], FileMode.Create))
        {
            // ReBuzz's settings, with LF line ends to suit this repository's .gitattributes
            var ws = new XmlWriterSettings() { NamespaceHandling = NamespaceHandling.OmitDuplicates, NewLineOnAttributes = false, Indent = true, NewLineChars = "\n" };
            using var w = XmlWriter.Create(output, ws);
            new XmlSerializer(typeof(BMXMLSong)).Serialize(w, song);
        }

        return Check(args[1]);
    }

    // The same reads BMXMLFile.Load and LoadSongData make, without ReBuzz behind them.
    static int Check(string path)
    {
        BMXMLSong t;
        using (var input = new FileStream(path, FileMode.Open))
        using (var r = XmlReader.Create(input))
            t = (BMXMLSong)new XmlSerializer(typeof(BMXMLSong)).Deserialize(r);

        var errors = new List<string>();
        void Need(bool ok, string what) { if (!ok) errors.Add(what); }

        Need(t.SubSenctions != null, "SubSenctions");
        Need(t.Waves != null, "Waves");
        Need(t.MachineGroup != null, "MachineGroup");
        Need(t.Sequences != null, "Sequences");
        Need(t.MachineConnections != null, "MachineConnections");
        Need(t.Machines != null && t.Machines.Length > 0 && t.Machines[0].Type == MachineType.Master, "Master first");

        var names = new Dictionary<string, BMXMLMachine>();
        foreach (var m in t.Machines)
        {
            string name = XmlConvert.DecodeName(m.Name);
            Need(!names.ContainsKey(name), "duplicate machine " + name);
            names[name] = m;
            Need(Encoding.ASCII.GetBytes(name).Length > 0, "name " + name);
            Need(m.ParameterGroups != null && m.ParameterGroups.Length == 3, name + ": three parameter groups");
            Need(m.Attributes != null, name + ": Attributes");
            Need(m.Patterns != null, name + ": Patterns");
            foreach (var g in m.ParameterGroups ?? Array.Empty<BMXMLParameterGroup>())
                foreach (var p in g.Parameters ?? Array.Empty<BMXMLParameter>())
                {
                    Need(p.Values != null, name + "/" + p.Name + ": Values");
                    foreach (var v in p.Values ?? Array.Empty<BMXMLParameterValue>())
                        Need(v.Value == p.NoValue || (v.Value >= p.MinValue && v.Value <= p.MaxValue), name + "/" + p.Name + ": value " + v.Value);
                }
            if (m.Type == MachineType.Master)
            {
                var mg = m.ParameterGroups[1];
                Console.WriteLine($"master: volume {mg.Parameters[0].Values[0].Value}, bpm {mg.Parameters[1].Values[0].Value}, tpb {mg.Parameters[2].Values[0].Value}");
            }
        }

        foreach (var m in t.Machines)
        {
            string name = XmlConvert.DecodeName(m.Name);
            string ed = XmlConvert.DecodeName(m.EditorMachine);
            if (!string.IsNullOrEmpty(ed))
            {
                Need(names.ContainsKey(ed), name + ": editor machine exists");
                if (names.TryGetValue(ed, out var em)) CheckEditorData(name, m, em, names, Need);
            }
            else Need(m.Patterns.Length == 0 || name[0] == 1, name + ": has patterns but no editor");
        }

        foreach (var c in t.MachineConnections)
        {
            Need(names.ContainsKey(XmlConvert.DecodeName(c.Source)), "connection source " + c.Source);
            Need(names.ContainsKey(XmlConvert.DecodeName(c.Destination)), "connection destination " + c.Destination);
            Need(c.SourceChannels != null && c.DestinationChannels != null, "connection channels " + c.Source);
        }

        foreach (var s in t.Sequences)
        {
            string name = XmlConvert.DecodeName(s.Machine);
            Need(names.ContainsKey(name), "sequence machine " + name);
            Need(s.Events != null, "sequence events " + name);
            foreach (var e in s.Events ?? Array.Empty<BMXMLSequenceEvent>())
            {
                var pat = names[name].Patterns.FirstOrDefault(p => p.Name == e.Pattern);
                Need(pat != null, name + ": sequence pattern " + e.Pattern);
                Need(pat == null || (e.Span == pat.Length && e.Time + e.Span <= t.SongEnd), name + ": event at " + e.Time);
            }
        }

        Console.WriteLine($"{t.Machines.Length} machines, {t.MachineConnections.Length} connections, {t.Sequences.Length} sequences, song end {t.SongEnd}");
        foreach (var e in errors) Console.WriteLine("ERROR " + e);
        Console.WriteLine(errors.Count == 0 ? "read back: ok" : "read back: " + errors.Count + " problems");
        return errors.Count == 0 ? 0 : 1;
    }

    // Reads an editor's data as PatternEditorUtils.ParsePatternXPData does (version 3), resolving each
    // column's parameter as GetParameter does with the saved layout.
    static void CheckEditorData(string name, BMXMLMachine m, BMXMLMachine editor, Dictionary<string, BMXMLMachine> names, Action<bool, string> Need)
    {
        byte[] d = editor.Data;
        Need(d != null && d.Length > 5 && d[0] == 3, name + ": editor data is PatternXP version 3");
        if (d == null || d.Length <= 5 || d[0] != 3) return;
        int i = 1;
        int ReadInt() { int v = BitConverter.ToInt32(d, i); i += 4; return v; }
        string ReadString() { int s = i; while (d[i] != 0) i++; i++; return Encoding.ASCII.GetString(d, s, i - 1 - s); }

        int numpat = ReadInt();
        Need(numpat == m.Patterns.Length, name + ": editor pattern count");
        int events = 0;
        for (int p = 0; p < numpat; p++)
        {
            string pname = ReadString();
            var pat = m.Patterns.FirstOrDefault(x => x.Name == pname);
            Need(pat != null, name + ": editor pattern " + pname);
            int rpb = ReadInt();
            int count = ReadInt();
            for (int c = 0; c < count; c++)
            {
                string machine = ReadString();
                int index = ReadInt(), track = ReadInt();
                i += 1;                                                   // graphical
                Need(names.ContainsKey(machine), name + ": column machine " + machine);
                var target = names[machine];
                int globals = target.ParameterGroups[1].Parameters.Length;
                BMXMLParameter par = index < globals && track == 0
                    ? target.ParameterGroups[1].Parameters[index]
                    : target.ParameterGroups[2].Parameters.ElementAtOrDefault(index - globals);
                Need(par != null, name + ": column parameter " + index);
                Need(index < globals || track < target.ParameterGroups[2].TrackCount, name + ": column track " + track);
                int n = ReadInt();
                for (int e = 0; e < n; e++)
                {
                    int row = ReadInt(), value = ReadInt();
                    Need(pat == null || row * 4 / rpb < pat.Length, name + "/" + pname + ": row " + row);
                    events++;
                }
            }
        }
        Need(i == d.Length, name + ": editor data length");
        Console.WriteLine($"{name}: {numpat} patterns, {events} events");
    }
}
