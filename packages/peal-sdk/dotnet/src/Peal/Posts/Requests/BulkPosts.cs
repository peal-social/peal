using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record BulkPosts
{
    /// <summary>
    /// Any text of your choosing, 1 to 255 characters, such as a UUID, that makes the request safe to send again: within 24 hours, the same key with the same body answers what the first request made.
    /// </summary>
    [JsonIgnore]
    public string? IdempotencyKey { get; set; }

    /// <summary>
    /// The posts to create, 1 to 50, taken in order.
    /// </summary>
    [JsonPropertyName("posts")]
    public IEnumerable<BulkPost> Posts { get; set; } = new List<BulkPost>();

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
