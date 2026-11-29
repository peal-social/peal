using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record PostWarningChannelsDropped : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ids of the channels left out, which are no longer connected.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string> ChannelIds { get; set; } = new List<string>();

    /// <summary>
    /// The id of the channel set they belong to.
    /// </summary>
    [JsonPropertyName("channelSetId")]
    public required string ChannelSetId { get; set; }

    /// <summary>
    /// The channel set's name.
    /// </summary>
    [JsonPropertyName("channelSetName")]
    public required string ChannelSetName { get; set; }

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
