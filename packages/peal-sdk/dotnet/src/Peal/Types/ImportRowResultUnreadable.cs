using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ImportRowResultUnreadable : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Set when the row has more or fewer cells than the first line names, as a comma its text did not quote makes it. Such a row is not read at all, and `problems` is empty.
    /// </summary>
    [JsonPropertyName("cells")]
    public ImportRowResultUnreadableCells? Cells { get; set; }

    /// <summary>
    /// The cells that could not be read.
    /// </summary>
    [JsonPropertyName("problems")]
    public IEnumerable<ImportCellProblem> Problems { get; set; } = new List<ImportCellProblem>();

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
