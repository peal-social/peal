using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An article of the workspace: a post for one of its websites, with a title, a body, an excerpt, tags, categories and a cover.
/// </summary>
[Serializable]
public record Article : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The user id of the member who wrote it, or null when an API key did.
    /// </summary>
    [JsonPropertyName("authorId")]
    public string? AuthorId { get; set; }

    /// <summary>
    /// The article's body.
    /// </summary>
    [JsonPropertyName("body")]
    public required ArticleBody Body { get; set; }

    /// <summary>
    /// The categories' names, as the site shows them.
    /// </summary>
    [JsonPropertyName("categories")]
    public IEnumerable<string> Categories { get; set; } = new List<string>();

    /// <summary>
    /// The id of the website's channel.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The id of the image of the library that is the post's featured image, or null.
    /// </summary>
    [JsonPropertyName("coverMediaId")]
    public string? CoverMediaId { get; set; }

    /// <summary>
    /// When the article was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The short summary the site shows with the post, or null.
    /// </summary>
    [JsonPropertyName("excerpt")]
    public string? Excerpt { get; set; }

    /// <summary>
    /// The article's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// What the site makes of the article when Peal sends it.
    /// </summary>
    [JsonPropertyName("siteStatus")]
    public required ArticleSiteStatus SiteStatus { get; set; }

    /// <summary>
    /// Where the article stands.
    /// </summary>
    [JsonPropertyName("state")]
    public required ArticleState State { get; set; }

    /// <summary>
    /// The tags' names, as the site shows them.
    /// </summary>
    [JsonPropertyName("tags")]
    public IEnumerable<string> Tags { get; set; } = new List<string>();

    /// <summary>
    /// The article's title.
    /// </summary>
    [JsonPropertyName("title")]
    public required string Title { get; set; }

    /// <summary>
    /// When the article last changed, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("updatedAt")]
    public required DateTime UpdatedAt { get; set; }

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
