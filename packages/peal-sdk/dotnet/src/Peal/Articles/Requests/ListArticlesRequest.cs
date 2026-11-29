using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ListArticlesRequest
{
    /// <summary>
    /// The `nextCursor` of the previous page, for the next one. Left out, the first page.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many articles to answer, from 1 to 100. 50 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// Only the articles in this state. Left out, all of them.
    /// </summary>
    [JsonIgnore]
    public ArticleStateName? Status { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
