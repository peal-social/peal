using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record NewReviewLink
{
    /// <summary>
    /// The id of the post.
    /// </summary>
    [JsonIgnore]
    public required string PostId { get; set; }

    /// <summary>
    /// What whoever opens the link may do. An API key or an OAuth client may not make a link that approves.
    /// </summary>
    [JsonPropertyName("access")]
    public required ReviewLinkAccess Access { get; set; }

    /// <summary>
    /// How many hours the link works, from 1 to 2160 (90 days). 336 (14 days) when left out.
    /// </summary>
    [JsonPropertyName("expiresInHours")]
    public int? ExpiresInHours { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
