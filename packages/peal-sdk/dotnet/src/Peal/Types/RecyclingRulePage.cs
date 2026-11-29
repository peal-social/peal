using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A page of the workspace's recycling rules, oldest first.
/// </summary>
[Serializable]
public record RecyclingRulePage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The rules of this page, oldest first.
    /// </summary>
    [JsonPropertyName("items")]
    public IEnumerable<RecyclingRule> Items { get; set; } = new List<RecyclingRule>();

    /// <summary>
    /// Pass it as `cursor` for the next page; null on the last page.
    /// </summary>
    [JsonPropertyName("nextCursor")]
    public string? NextCursor { get; set; }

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
