using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record NewArticle
{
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

    /// <summary>
    /// The id of the website's channel, as `channels.list` answers it: a channel connected with `connectSite`.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// When to send it: given, the article is scheduled at once; left out, it is a draft.
    /// </summary>
    [JsonPropertyName("schedule")]
    public ArticleTime? Schedule { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
