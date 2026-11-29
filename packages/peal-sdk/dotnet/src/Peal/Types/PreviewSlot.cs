using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A coming slot of a queue, and the post that holds it, if one does.
/// </summary>
[Serializable]
public record PreviewSlot : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When the slot comes, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("at")]
    public required DateTime At { get; set; }

    /// <summary>
    /// The id of the post that holds the slot. Null while it is free.
    /// </summary>
    [JsonPropertyName("postId")]
    public string? PostId { get; set; }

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
