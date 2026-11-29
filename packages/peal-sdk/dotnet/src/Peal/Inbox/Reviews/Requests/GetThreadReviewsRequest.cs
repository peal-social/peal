using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record GetThreadReviewsRequest
{
    /// <summary>
    /// The id of the location's thread, as `inbox.reviews.listThreads` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ThreadId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
