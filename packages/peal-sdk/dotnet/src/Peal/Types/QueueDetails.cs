using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A queue's name, time zone, slots and channels, as a member writes them.
/// </summary>
[Serializable]
public record QueueDetails : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ids of the channels a post added to it goes to when it names none, 50 at most, each once, connected now. Left out, none: a post added to it then names its channels.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string>? ChannelIds { get; set; }

    /// <summary>
    /// The id of a channel set such a post goes to as well, as `channels.sets.list` answers it. Left out, none.
    /// </summary>
    [JsonPropertyName("channelSetId")]
    public string? ChannelSetId { get; set; }

    /// <summary>
    /// True to make it the workspace's default queue, instead of the one that was. Left out, false; the first queue of a workspace is its default.
    /// </summary>
    [JsonPropertyName("isDefault")]
    public bool? IsDefault { get; set; }

    /// <summary>
    /// The queue's name: 60 characters at most, on one line, with no spaces at either end. No other queue of the workspace may have it, whatever its case.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// Its week: 100 slots at most, each day and time once.
    /// </summary>
    [JsonPropertyName("slots")]
    public IEnumerable<QueueSlot> Slots { get; set; } = new List<QueueSlot>();

    /// <summary>
    /// The IANA time zone of its slots, such as `Europe/Paris`, kept as written. An offset such as `+01:00` is refused.
    /// </summary>
    [JsonPropertyName("timeZone")]
    public required string TimeZone { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
