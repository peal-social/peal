using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Where a post's parts are on a channel. Parts go out in order, and nothing is sent after one that failed, was cancelled or has no confirmed outcome. A repost sends from the part that stopped, never one that is live; a target failed as `partsNotSent` takes none.
/// </summary>
[Serializable]
public record TargetParts : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many parts the post has on the channel: 1 for a post alone.
    /// </summary>
    [JsonPropertyName("count")]
    public required int Count { get; set; }

    /// <summary>
    /// The parts that are live on the channel, in order. On a target that is not published, the part that stopped is the one after the last live.
    /// </summary>
    [JsonPropertyName("live")]
    public IEnumerable<LivePart> Live { get; set; } = new List<LivePart>();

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
