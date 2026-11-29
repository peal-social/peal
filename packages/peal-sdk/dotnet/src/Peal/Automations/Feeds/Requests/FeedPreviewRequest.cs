using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record FeedPreviewRequest
{
    /// <summary>
    /// What the feed's posts say: 1000 characters at most and not blank, where `{title}`, `{link}` and `{summary}` are replaced by the item's (a summary gives 280 characters at most). Filled to the longest an item may give, it must still fit a post. By default the title, a blank line and the link.
    /// </summary>
    [JsonPropertyName("template")]
    public string? Template { get; set; }

    /// <summary>
    /// The feed's address: a public HTTPS address, 2048 characters at most.
    /// </summary>
    [JsonPropertyName("url")]
    public required string Url { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
