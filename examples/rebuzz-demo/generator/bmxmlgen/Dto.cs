// The song classes below are copied unchanged from ReBuzz (ReBuzz/FileOps/BMXMLFile.cs), with the
// enums they use from BuzzGUI.Interfaces, so XmlSerializer writes and reads exactly what ReBuzz does.
using System;
using System.Collections.Generic;
using System.Xml.Serialization;

namespace ReBuzz.FileOps
{
    public enum MachineType { Master, Generator, Effect }
    public enum ParameterGroupType { Input, Global, Track };
    public enum ParameterType { Note, Switch, Byte, Word, Internal = 127 }
    [Flags]
    public enum ParameterFlags { None = 0, Wave = 1, State = 2, TickOnEdit = 4, TiedToNext = 8, Ascii = 16 }
    public enum SequenceEventType { PlayPattern, Break, Mute, Thru, Off };
    [Flags]
    public enum WaveFlags { Loop = 1, Not16Bit = 4, Stereo = 8, BidirectionalLoop = 16 };
    public enum WaveFormat { Int16, Float32, Int32, Int24 };
    [Flags]
    public enum MachineInfoFlags
    {
        MONO_TO_STEREO = (1 << 0), PLAYS_WAVES = (1 << 1), USES_LIB_INTERFACE = (1 << 2), USES_INSTRUMENTS = (1 << 3),
        DOES_INPUT_MIXING = (1 << 4), NO_OUTPUT = (1 << 5), CONTROL_MACHINE = (1 << 6), INTERNAL_AUX = (1 << 7),
        EXTENDED_MENUS = (1 << 8), PATTERN_EDITOR = (1 << 9), PE_NO_CLIENT_EDGE = (1 << 10), GROOVE_CONTROL = (1 << 11),
        DRAW_PATTERN_BOX = (1 << 12), STEREO_EFFECT = (1 << 13), MULTI_IO = (1 << 14), PREFER_MIDI_NOTES = (1 << 15),
        LOAD_DATA_RUNTIME = (1 << 16), ALWAYS_SHOW_PLUGS = (1 << 17)
    }

    [XmlRoot(ElementName = "ReBuzzSong")]
    public class BMXMLSong
    {
        [XmlAttribute]
        public string Name { get; set; }
        [XmlAttribute]
        public int Build { get; set; }
        [XmlAttribute]
        public string BuildString { get; set; }

        public BMXMLMachine[] Machines { get; set; }

        public BMXMLMachineGroup[] MachineGroup { get; set; }

        public BMXMLSequence[] Sequences { get; set; }
        public BMXMLWave[] Waves { get; set; }

        public BMXMLSubSection[] SubSenctions;

        public BMXMLMachineConnection[] MachineConnections { get; set; }
        public string InfoText { get; set; }
        public int LoopStart { get; set; }
        public int LoopEnd { get; set; }
        public int SongEnd { get; set; }
        public int Speed { get; set; }
        public bool Looping { get; set; }

        public BMXMLParameterMidiBinding[] ParameterMidiBindings { get; set; }

    }

    [XmlType(TypeName = "Machine")]
    public class BMXMLMachine
    {
        public string Library { get; set; }
        public byte[] Data { get; set; }
        public string EditorMachine { get; set; }
        public string Name { get; set; }
        public BMXMLPattern[] Patterns { get; set; }
        public BMXMLParameterGroup[] ParameterGroups { get; set; }
        public BMXMLAttribute[] Attributes { get; set; }
        public MachineType Type { get; set; }
        public float X { get; set; }
        public float Y { get; set; }
        public bool IsMuted { get; set; }
        public int MIDIInputChannel { get; set; }
        public int OverrideLatency { get; set; }
        public int OversampleFactor { get; set; }
        public bool IsWireless { get; set; }
        public int BaseOctave { get; set; }
        public bool ParameterWindowVisible { get; set; }
        public bool GUIWindowVisible { get; set; }
        public BMXMLMachineWindow GUIWindow { get; set; }
        public BMXMLMachineWindow ParameterWindow { get; set; }
        public bool IsBypassed { get; set; }
    }

    [XmlType(TypeName = "ParameterMidiBinding")]
    public class BMXMLParameterMidiBinding
    {
        public string Machine { get; set; }
        public int Group { get; set; }
        public int Track { get; set; }
        public int ParamIndex { get; set; }
        public int MidiChannel { get; set; }
        public int MidiController { get; set; }
    }

    [XmlType(TypeName = "MachineGroup")]
    public class BMXMLMachineGroup
    {
        public string Name { get; set; }
        public float X { get; set; }
        public float Y { get; set; }
        public bool IsGrouped { get; set; }
        public string MainInputMachineName { get; set; }
        public string MainOutputMachineName { get; set; }

        public BMXMLMachineGroupMachine[] Machines { get; set; }
    }

    [XmlType(TypeName = "MachineGroupMachine")]
    public class BMXMLMachineGroupMachine
    {
        public string Name { get; set; }
        public float X { get; set; }
        public float Y { get; set; }
    }

    [XmlType(TypeName = "ParameterGroup")]
    public class BMXMLParameterGroup
    {
        public ParameterGroupType Type { get; set; }
        public BMXMLParameter[] Parameters { get; set; }
        public int TrackCount { get; set; }
    }

    [XmlType(TypeName = "Parameter")]
    public class BMXMLParameter
    {
        public ParameterType Type { get; set; }

        public string Name { get; set; }

        public string Description { get; set; }

        public int MinValue { get; set; }

        public int MaxValue { get; set; }

        public int NoValue { get; set; }

        public ParameterFlags Flags { get; set; }

        public int DefValue { get; set; }

        public BMXMLParameterValue[] Values;
    }

    [XmlType(TypeName = "Value")]
    public class BMXMLParameterValue
    {
        public int Track { get; set; }
        public int Value { get; set; }
    }

    [XmlType(TypeName = "Sequence")]
    public class BMXMLSequence
    {
        public BMXMLSequenceEvent[] Events { get; set; }
        public string Machine { get; set; }
        public bool IsDisabled { get; set; }
    }

    [XmlType(TypeName = "Event")]
    public class BMXMLSequenceEvent
    {
        public int Time { get; set; }
        public SequenceEventType Type { get; set; }
        public int Span { get; set; }
        public string Pattern { get; set; }
    }

    [XmlType(TypeName = "Info")]
    public class BMXMLMachineInfo
    {
        [XmlAttribute]
        public MachineType Type { get; set; }
        [XmlAttribute]
        public int Version { get; set; }
        [XmlAttribute]
        public int InternalVersion { get; set; }
        [XmlAttribute]
        public MachineInfoFlags Flags { get; set; }
        [XmlAttribute]
        public int MinTracks { get; set; }
        [XmlAttribute]
        public int MaxTracks { get; set; }
        [XmlAttribute]
        public string Name { get; set; }
        [XmlAttribute]
        public string ShortName { get; set; }
        [XmlAttribute]
        public string Author { get; set; }
    }

    [XmlType(TypeName = "Pattern")]
    public class BMXMLPattern
    {
        public string Name { get; set; }
        public int Length { get; set; }
        public BMXMLPatternColumn[] Columns { get; set; }
    }

    [XmlType(TypeName = "Wave")]
    public class BMXMLWave
    {
        public string Name { get; set; }
        public int Index { get; set; }
        public BMXMLWaveLayer[] Layers { get; set; }
        public float Volume { get; set; }
        public WaveFlags Flags { get; set; }
        public string FileName { get; set; }
    }

    [XmlType(TypeName = "Layer")]
    public class BMXMLWaveLayer
    {
        public string Path { get; set; }
        public int RootNote { get; set; }
        public int LoopStart { get; set; }
        public int LoopEnd { get; set; }
        public int ChannelCount { get; set; }
        public WaveFormat Format { get; set; }
        public int SampleCount { get; set; }
        public int SampleRate { get; set; }
        public byte[] Samples { get; set; }
    }

    [XmlType(TypeName = "SubSection")]
    public class BMXMLSubSection
    {
        public string Name { get; set; }
        public byte[] Data { get; set; }
    }

    [XmlType(TypeName = "MachineConnection")]
    public class BMXMLMachineConnection
    {
        public string Source { get; set; }
        public string Destination { get; set; }
        public int Amp { get; set; }
        public int Pan { get; set; }
        public int SourceChannel { get; set; }
        public int DestinationChannel { get; set; }

        public List<int> SourceChannels { get; set; }
        public List<int> DestinationChannels { get; set; }
    }

    [XmlType(TypeName = "Attribute")]
    public class BMXMLAttribute
    {
        public string Name { get; set; }
        public int Value { get; set; }
        /*
        public int MinValue { get; set; }
        public int MaxValue { get; set; }
        public int DefValue { get; set; }

        public bool HasUserDefValue { get; set; }
        public int UserDefValue { get; set; }
        public bool UserDefValueOverridesPreset { get; set; }
        */
    }

    [XmlType(TypeName = "PatternColumn")]
    public class BMXMLPatternColumn
    {
        public string Machine { get; set; }
        public int Group { get; set; }
        public int IndexInGroup { get; set; }
        public int Track { get; set; }
        public BMXMLColumnEvent[] Events { get; set; }
        public BMXMLMetadata[] Metadata { get; set; }
    }

    [XmlType(TypeName = "ColumnEvent")]
    public class BMXMLColumnEvent
    {
        public int Time { get; set; }
        public int Value { get; set; }
        public int Duration { get; set; }
    }

    [XmlType(TypeName = "Metadata")]
    public class BMXMLMetadata
    {
        public string Key { get; set; }
        public string Value { get; set; }
    }

    [XmlType(TypeName = "Window")]
    public class BMXMLMachineWindow
    {
        public double Left { get; set; }
        public double Top { get; set; }
        public double Right { get; set; }
        public double Bottom { get; set; }
    }
}
