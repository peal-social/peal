using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A channel set's name, channels and options, as a member writes them.
/// </summary>
[Serializable]
public record ChannelSetDetails : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ids of the set's channels, in order, 1 to 50, each once, as `channels.list` answers them. Each must be connected now.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string> ChannelIds { get; set; } = new List<string>();

    /// <summary>
    /// The set's name: 60 characters at most, on one line, with no spaces at either end. No other set of the workspace may have it, whatever its case.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// The options posts made with the set take on some of its channels, once per channel. Unfinished options are kept, and checked when a post that takes them is scheduled. Left out, none.
    /// </summary>
    [JsonPropertyName("options")]
    public IEnumerable<ChannelOptions>? Options { get; set; }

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
