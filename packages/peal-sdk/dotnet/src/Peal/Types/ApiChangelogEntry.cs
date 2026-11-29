using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One release of the API: what it changed from the one before.
/// </summary>
[Serializable]
public record ApiChangelogEntry : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many additions the release made in all: operations, fields, values and errors.
    /// </summary>
    [JsonPropertyName("additions")]
    public required int Additions { get; set; }

    /// <summary>
    /// The changes that could break a client. Empty in almost every release: the API only grows.
    /// </summary>
    [JsonPropertyName("breaking")]
    public IEnumerable<BreakingChange> Breaking { get; set; } = new List<BreakingChange>();

    /// <summary>
    /// The day of the release, in UTC (ISO 8601, as `2026-11-09`), which is the API's version.
    /// </summary>
    [JsonPropertyName("date")]
    public required DateOnly Date { get; set; }

    /// <summary>
    /// The operations the release deprecated, by operation id (`posts.list`).
    /// </summary>
    [JsonPropertyName("deprecations")]
    public IEnumerable<string> Deprecations { get; set; } = new List<string>();

    /// <summary>
    /// The operations the release added, by operation id.
    /// </summary>
    [JsonPropertyName("operations")]
    public IEnumerable<string> Operations { get; set; } = new List<string>();

    /// <summary>
    /// The release's title.
    /// </summary>
    [JsonPropertyName("title")]
    public required string Title { get; set; }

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
