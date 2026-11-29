using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record NewInboxReply
{
    /// <summary>
    /// The id of the comment, as a thread's `comments` lists it.
    /// </summary>
    [JsonIgnore]
    public required string CommentId { get; set; }

    /// <summary>
    /// Any text of your choosing, 1 to 255 characters, new for each reply. Sent again within 24 hours with the same comment and text, it answers what the first request made and makes nothing more.
    /// </summary>
    [JsonIgnore]
    public string? IdempotencyKey { get; set; }

    /// <summary>
    /// The reply, in plain text: 1 to 5000 characters, and no longer than the platform takes.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
