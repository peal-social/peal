using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The posts and articles that show a media, by what deleting it would do to them.
/// </summary>
[Serializable]
public record MediaUsage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ids of the drafts that show it, which lose it when it is deleted.
    /// </summary>
    [JsonPropertyName("drafts")]
    public IEnumerable<string> Drafts { get; set; } = new List<string>();

    /// <summary>
    /// The ids of the posts scheduled or publishing that show it, which keep it from being deleted.
    /// </summary>
    [JsonPropertyName("scheduled")]
    public IEnumerable<string> Scheduled { get; set; } = new List<string>();

    /// <summary>
    /// The ids of the articles not yet on their site nor on their way (drafts, failed ones and those to check) that show it, which lose it when it is deleted.
    /// </summary>
    [JsonPropertyName("draftArticles")]
    public IEnumerable<string> DraftArticles { get; set; } = new List<string>();

    /// <summary>
    /// The ids of the articles scheduled or publishing that show it, which keep it from being deleted.
    /// </summary>
    [JsonPropertyName("scheduledArticles")]
    public IEnumerable<string> ScheduledArticles { get; set; } = new List<string>();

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
