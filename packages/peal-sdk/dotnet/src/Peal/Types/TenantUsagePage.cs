using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A page of a partner's workspaces and what each used.
/// </summary>
[Serializable]
public record TenantUsagePage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What to pass as `before` for the next page. Null on the last page.
    /// </summary>
    [JsonPropertyName("next")]
    public string? Next { get; set; }

    /// <summary>
    /// How many workspaces the partner owns, its home workspace left out.
    /// </summary>
    [JsonPropertyName("total")]
    public required int Total { get; set; }

    /// <summary>
    /// The page's workspaces, newest first, as the list of the partner's workspaces orders them. The home workspace comes first, on the first page only.
    /// </summary>
    [JsonPropertyName("workspaces")]
    public IEnumerable<TenantUsage> Workspaces { get; set; } = new List<TenantUsage>();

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
