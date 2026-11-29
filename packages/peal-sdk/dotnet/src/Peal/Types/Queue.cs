using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A weekly timetable of slots in a time zone, for some channels and one channel set at most. A post added to it takes its next free slot.
/// </summary>
[Serializable]
public record Queue : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ids of the channels a post added to it goes to when it names none, as saved.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string> ChannelIds { get; set; } = new List<string>();

    /// <summary>
    /// The id of the channel set such a post goes to as well. Null when none.
    /// </summary>
    [JsonPropertyName("channelSetId")]
    public string? ChannelSetId { get; set; }

    /// <summary>
    /// When the queue was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The queue's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// Whether it is the workspace's default queue, which a post added to no queue in particular takes.
    /// </summary>
    [JsonPropertyName("isDefault")]
    public required bool IsDefault { get; set; }

    /// <summary>
    /// The queue's name. No other queue of the workspace has it, whatever its case.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// Its week, by day and time.
    /// </summary>
    [JsonPropertyName("slots")]
    public IEnumerable<QueueSlot> Slots { get; set; } = new List<QueueSlot>();

    /// <summary>
    /// The IANA time zone its slots are wall-clock times of, such as `Europe/Paris`.
    /// </summary>
    [JsonPropertyName("timeZone")]
    public required string TimeZone { get; set; }

    /// <summary>
    /// Those of `channelIds` disconnected since: a post that takes the queue's channels skips them, and says so in its `warnings`.
    /// </summary>
    [JsonPropertyName("unavailableChannelIds")]
    public IEnumerable<string> UnavailableChannelIds { get; set; } = new List<string>();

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
