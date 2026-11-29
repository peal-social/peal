using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a post on one channel may hold: its platform's rules, and what its account narrows in them.
/// </summary>
[Serializable]
public record ChannelCapabilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What the channel's own account narrows, read from the platform now, or why it could not be read.
    /// </summary>
    [JsonPropertyName("account")]
    public required AccountStanding Account { get; set; }

    /// <summary>
    /// The rules of the channel's platform.
    /// </summary>
    [JsonPropertyName("capabilities")]
    public required PlatformCapabilities Capabilities { get; set; }

    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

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
