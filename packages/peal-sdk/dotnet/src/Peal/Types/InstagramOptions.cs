using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on an Instagram account: its caption is the post's text. Scheduling needs none of them; `format` `story` makes it a story, sent without the post's text and taking none of the other options; `shareToFeed`, `coverMediaId`, `thumbOffsetMs`, `audioName` and `trialReel` are for a post of one video (a reel), and each of `collaborators` receives an invitation.
/// </summary>
[Serializable]
public record InstagramOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// For a reel: the name of its audio, on one line, 100 characters at most. Instagram lets it be renamed once.
    /// </summary>
    [JsonPropertyName("audioName")]
    public string? AudioName { get; set; }

    /// <summary>
    /// The usernames of other accounts invited to co-author the post, 3 at most. Each receives an invitation, so set it only for accounts the user named.
    /// </summary>
    [JsonPropertyName("collaborators")]
    public IEnumerable<string>? Collaborators { get; set; }

    /// <summary>
    /// For a reel: the id of a JPEG of the workspace's library, 8388608 bytes at most, as its cover. It wins over `thumbOffsetMs`.
    /// </summary>
    [JsonPropertyName("coverMediaId")]
    public string? CoverMediaId { get; set; }

    /// <summary>
    /// `story`: one image or video, shown for 24 hours, sent without the post's text. A feed post when left out or `feed`.
    /// </summary>
    [JsonPropertyName("format")]
    public InstagramFormat? Format { get; set; }

    /// <summary>
    /// For a reel: shows it in the feed too, besides the Reels tab. Instagram decides when left out.
    /// </summary>
    [JsonPropertyName("shareToFeed")]
    public bool? ShareToFeed { get; set; }

    /// <summary>
    /// For a reel: the frame used as its cover, in milliseconds from its start. The first frame when left out.
    /// </summary>
    [JsonPropertyName("thumbOffsetMs")]
    public int? ThumbOffsetMs { get; set; }

    /// <summary>
    /// Makes the reel a trial reel, shared with non-followers first, and says how it graduates.
    /// </summary>
    [JsonPropertyName("trialReel")]
    public InstagramTrialReel? TrialReel { get; set; }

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
