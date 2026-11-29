using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a CSV import came to.
/// </summary>
[Serializable]
public record ImportResult : IJsonOnDeserialized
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
    /// Whether it only checked the file.
    /// </summary>
    [JsonPropertyName("dryRun")]
    public required bool DryRun { get; set; }

    /// <summary>
    /// One result per row, in the file's order.
    /// </summary>
    [JsonPropertyName("rows")]
    public IEnumerable<ImportRowResult> Rows { get; set; } = new List<ImportRowResult>();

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
