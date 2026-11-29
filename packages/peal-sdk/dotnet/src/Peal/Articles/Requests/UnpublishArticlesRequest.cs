using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record UnpublishArticlesRequest
{
    /// <summary>
    /// The article's id, as `articles.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ArticleId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
