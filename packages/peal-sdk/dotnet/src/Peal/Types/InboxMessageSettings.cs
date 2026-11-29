using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a workspace decided about its direct messages.
/// </summary>
[Serializable]
public record InboxMessageSettings : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The applications the owner let read and answer the workspace's direct messages.
    /// </summary>
    [JsonPropertyName("applications")]
    public IEnumerable<InboxMessageApplication> Applications { get; set; } =
        new List<InboxMessageApplication>();

    /// <summary>
    /// The channels whose direct messages are on.
    /// </summary>
    [JsonPropertyName("channels")]
    public IEnumerable<InboxMessageChannel> Channels { get; set; } =
        new List<InboxMessageChannel>();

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
