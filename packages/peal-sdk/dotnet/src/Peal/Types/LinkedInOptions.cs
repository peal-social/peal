using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on a LinkedIn profile or company page: its commentary is the post's text. Scheduling needs none of them; a link (`linkUrl`) needs its `linkTitle`.
/// </summary>
[Serializable]
public record LinkedInOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Keeps others from resharing the post.
    /// </summary>
    [JsonPropertyName("disableReshare")]
    public bool? DisableReshare { get; set; }

    /// <summary>
    /// The title of the document the post shows, 400 characters at most.
    /// </summary>
    [JsonPropertyName("documentTitle")]
    public string? DocumentTitle { get; set; }

    /// <summary>
    /// The description of the link the post shows, 4000 characters at most.
    /// </summary>
    [JsonPropertyName("linkDescription")]
    public string? LinkDescription { get; set; }

    /// <summary>
    /// The title of the link the post shows, 400 characters at most. Needed with `linkUrl`.
    /// </summary>
    [JsonPropertyName("linkTitle")]
    public string? LinkTitle { get; set; }

    /// <summary>
    /// The address of a link the post shows, 2000 characters at most.
    /// </summary>
    [JsonPropertyName("linkUrl")]
    public string? LinkUrl { get; set; }

    /// <summary>
    /// The company pages the post names, 30 at most.
    /// </summary>
    [JsonPropertyName("mentions")]
    public IEnumerable<LinkedInMention>? Mentions { get; set; }

    /// <summary>
    /// Who sees the post.
    /// </summary>
    [JsonPropertyName("visibility")]
    public LinkedInVisibility? Visibility { get; set; }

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
