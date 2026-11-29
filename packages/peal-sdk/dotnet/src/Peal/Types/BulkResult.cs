using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a bulk request came to.
/// </summary>
[Serializable]
public record BulkResult : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many posts it made, or answered again from an earlier request.
    /// </summary>
    [JsonPropertyName("created")]
    public required int Created { get; set; }

    /// <summary>
    /// One result per post, in the order sent.
    /// </summary>
    [JsonPropertyName("items")]
    public IEnumerable<BulkPostResult> Items { get; set; } = new List<BulkPostResult>();

    /// <summary>
    /// How many posts it refused.
    /// </summary>
    [JsonPropertyName("refused")]
    public required int Refused { get; set; }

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
