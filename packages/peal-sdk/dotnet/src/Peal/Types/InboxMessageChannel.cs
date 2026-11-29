using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A channel whose direct messages its workspace turned on.
/// </summary>
[Serializable]
public record InboxMessageChannel : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The channel's id.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// When a member turned the channel's direct messages on, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("enabledAt")]
    public required DateTime EnabledAt { get; set; }

    /// <summary>
    /// The user id of the member who turned them on. Null once their account is closed.
    /// </summary>
    [JsonPropertyName("enabledBy")]
    public string? EnabledBy { get; set; }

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
