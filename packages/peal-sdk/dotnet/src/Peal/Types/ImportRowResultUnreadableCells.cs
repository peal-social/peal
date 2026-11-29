using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Set when the row has more or fewer cells than the first line names, as a comma its text did not quote makes it. Such a row is not read at all, and `problems` is empty.
/// </summary>
[Serializable]
public record ImportRowResultUnreadableCells : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many cells the first line names.
    /// </summary>
    [JsonPropertyName("expected")]
    public required int Expected { get; set; }

    /// <summary>
    /// How many cells the row has.
    /// </summary>
    [JsonPropertyName("found")]
    public required int Found { get; set; }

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
