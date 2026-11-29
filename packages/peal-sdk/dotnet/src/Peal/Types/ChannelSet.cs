using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A selection of the workspace's channels kept under a name, with the options posts take on some of them. A post names it in `channelSets` instead of listing its channels.
/// </summary>
[Serializable]
public record ChannelSet : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ids of the set's channels as saved, in the order chosen.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string> ChannelIds { get; set; } = new List<string>();

    /// <summary>
    /// When the set was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The channel set's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The set's name. No other set of the workspace has it, whatever its case.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// The options posts made with the set take on some of its channels, where the post gives none.
    /// </summary>
    [JsonPropertyName("options")]
    public IEnumerable<ChannelOptions> Options { get; set; } = new List<ChannelOptions>();

    /// <summary>
    /// Those of `channelIds` disconnected since: a post made with the set skips them, and says so in its `warnings`.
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
