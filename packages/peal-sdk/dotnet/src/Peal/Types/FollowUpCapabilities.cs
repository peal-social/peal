using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The parts a post may have on a platform after its first (`content.followUps`): replies in a thread, or comments under the post.
/// </summary>
[Serializable]
public record FollowUpCapabilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Who on the account may comment, where the platform restricts it: `pageAdministrator`, on a LinkedIn page, the page's administrator. Left out elsewhere.
    /// </summary>
    [JsonPropertyName("commentNeeds")]
    public FollowUpCapabilitiesCommentNeeds? CommentNeeds { get; set; }

    /// <summary>
    /// The limits on a comment's text, for `kind` `comment`.
    /// </summary>
    [JsonPropertyName("commentTextLimits")]
    public IEnumerable<TextLimit>? CommentTextLimits { get; set; }

    /// <summary>
    /// `thread`: replies, each to the part before it, which follow the rules of a post there, text and media. `comment`: comments the account posts under its post once it is live, text alone.
    /// </summary>
    [JsonPropertyName("kind")]
    public required FollowUpCapabilitiesKind Kind { get; set; }

    /// <summary>
    /// The most parts a post may have after its first.
    /// </summary>
    [JsonPropertyName("maxCount")]
    public required int MaxCount { get; set; }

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
