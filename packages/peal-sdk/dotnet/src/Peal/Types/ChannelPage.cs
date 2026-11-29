using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A page of the workspace's channels, oldest first.
/// </summary>
[Serializable]
public record ChannelPage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many channels match the `platform` and `q` asked for, by status, whatever `status` asked for.
    /// </summary>
    [JsonPropertyName("counts")]
    public required ChannelPageCounts Counts { get; set; }

    /// <summary>
    /// The channels of this page, oldest first.
    /// </summary>
    [JsonPropertyName("items")]
    public IEnumerable<Channel> Items { get; set; } = new List<Channel>();

    /// <summary>
    /// Pass it as `cursor`, with the same filters, for the next page. Null on the last page.
    /// </summary>
    [JsonPropertyName("nextCursor")]
    public string? NextCursor { get; set; }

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
