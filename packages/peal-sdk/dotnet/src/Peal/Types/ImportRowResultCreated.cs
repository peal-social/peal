using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ImportRowResultCreated : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The post made.
    /// </summary>
    [JsonPropertyName("post")]
    public required Post Post { get; set; }

    /// <summary>
    /// True when its idempotency key answered a post an earlier request made, as that post now stands.
    /// </summary>
    [JsonPropertyName("replayed")]
    public required bool Replayed { get; set; }

    /// <summary>
    /// The row's place under the file's first line, from 1. Blank lines are not counted.
    /// </summary>
    [JsonPropertyName("row")]
    public required int Row { get; set; }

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
