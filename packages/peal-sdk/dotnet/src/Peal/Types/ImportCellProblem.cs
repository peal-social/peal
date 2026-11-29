using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A cell of a CSV row that cannot be read, and why.
/// </summary>
[Serializable]
public record ImportCellProblem : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The cell's column.
    /// </summary>
    [JsonPropertyName("column")]
    public required ImportColumn Column { get; set; }

    /// <summary>
    /// `missing`: the row needs the cell, and it is empty. `invalid`: what it holds is not valid for its column.
    /// </summary>
    [JsonPropertyName("problem")]
    public required ImportCellProblemProblem Problem { get; set; }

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
