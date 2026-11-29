using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What an article says, and how it lands on the site.
/// </summary>
[Serializable]
public record ArticleInput : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The article's body.
    /// </summary>
    [JsonPropertyName("body")]
    public required ArticleBody Body { get; set; }

    /// <summary>
    /// The categories' names, as the site shows them: 20 at most, of 200 characters each. The site finds each whatever its case, or makes it (a category, when the account may manage them).
    /// </summary>
    [JsonPropertyName("categories")]
    public IEnumerable<string>? Categories { get; set; }

    /// <summary>
    /// The id of an image of the workspace's library, the post's featured image on the site. Null or left out, none.
    /// </summary>
    [JsonPropertyName("coverMediaId")]
    public string? CoverMediaId { get; set; }

    /// <summary>
    /// A short summary the site shows with the post, as plain text, 1000 characters at most. Null or left out, none.
    /// </summary>
    [JsonPropertyName("excerpt")]
    public string? Excerpt { get; set; }

    /// <summary>
    /// What the site makes of the article when Peal sends it. `publish` when left out.
    /// </summary>
    [JsonPropertyName("siteStatus")]
    public ArticleSiteStatus? SiteStatus { get; set; }

    /// <summary>
    /// The tags' names, as the site shows them: 20 at most, of 200 characters each, within what the site takes. The site finds each whatever its case, or makes it.
    /// </summary>
    [JsonPropertyName("tags")]
    public IEnumerable<string>? Tags { get; set; }

    /// <summary>
    /// The article's title, as plain text, 500 characters at most, or fewer when the site takes fewer. It may be blank while a draft.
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
