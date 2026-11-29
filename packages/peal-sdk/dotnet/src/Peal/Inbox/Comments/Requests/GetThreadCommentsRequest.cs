using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record GetThreadCommentsRequest
{
    /// <summary>
    /// The id of the thread, as `inbox.comments.listThreads` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ThreadId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
