using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on an X account. Who may reply, the community and the sharing go with a thread's first post. Scheduling needs none of them; `shareWithFollowers` needs `communityId`.
/// </summary>
[Serializable]
public record XOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the community the post goes to, as X gives it: digits.
    /// </summary>
    [JsonPropertyName("communityId")]
    public string? CommunityId { get; set; }

    /// <summary>
    /// Discloses AI-generated media, on each part with media. False when left out.
    /// </summary>
    [JsonPropertyName("madeWithAi")]
    public bool? MadeWithAi { get; set; }

    /// <summary>
    /// Labels every part of the post as a paid promotion. False when left out.
    /// </summary>
    [JsonPropertyName("paidPartnership")]
    public bool? PaidPartnership { get; set; }

    /// <summary>
    /// Who may reply to the post besides its author. Everyone when left out.
    /// </summary>
    [JsonPropertyName("replySettings")]
    public XReplySettings? ReplySettings { get; set; }

    /// <summary>
    /// Shows a community post on the followers' timelines too. Needs `communityId`. False when left out.
    /// </summary>
    [JsonPropertyName("shareWithFollowers")]
    public bool? ShareWithFollowers { get; set; }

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
