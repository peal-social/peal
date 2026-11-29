using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A page of a partner's customers, each with what needs attention.
/// </summary>
[Serializable]
public record PartnerHealth : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The partner account as a whole, on the first page only. Null on the others.
    /// </summary>
    [JsonPropertyName("account")]
    public PartnerHealthAccount? Account { get; set; }

    /// <summary>
    /// What to pass as `before` for the next page. Null on the last page.
    /// </summary>
    [JsonPropertyName("next")]
    public string? Next { get; set; }

    /// <summary>
    /// How many workspaces the partner owns.
    /// </summary>
    [JsonPropertyName("total")]
    public required int Total { get; set; }

    /// <summary>
    /// The page's workspaces, each with what needs attention.
    /// </summary>
    [JsonPropertyName("workspaces")]
    public IEnumerable<CustomerHealth> Workspaces { get; set; } = new List<CustomerHealth>();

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
