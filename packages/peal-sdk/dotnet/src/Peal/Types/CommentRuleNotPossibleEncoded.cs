using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The rule cannot answer, for `reason`: its keywords are none, more than 10 or longer than 60 characters (`keywords`), its reply is empty (`emptyReply`), it answers on no channel of the inbox (`noChannel`: a post's rule needs a post that went out), or (`channels`) no channel can carry its reply, or it is too long for one that could: `channels` says, for each channel, why not; its private reply is empty (`emptyPrivateReply`), or (`privateReply`) no channel that answers can carry it, or it is too long for one that could: each channel's `privateReply` says why not. Nothing was started or changed.
/// </summary>
[Serializable]
public record CommentRuleNotPossibleEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `CommentRuleNotPossible`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required CommentRuleNotPossibleEncodedTag Tag { get; set; }

    /// <summary>
    /// The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
    /// </summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>
    /// One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
    /// </summary>
    [JsonPropertyName("message")]
    public string? Message { get; set; }

    /// <summary>
    /// The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
    /// </summary>
    [JsonPropertyName("requestId")]
    public string? RequestId { get; set; }

    /// <summary>
    /// For each channel of the rule, whether it can carry the reply and the private reply, and why not.
    /// </summary>
    [JsonPropertyName("channels")]
    public IEnumerable<ChannelCommentRule> Channels { get; set; } = new List<ChannelCommentRule>();

    /// <summary>
    /// Why the rule cannot answer.
    /// </summary>
    [JsonPropertyName("reason")]
    public required CommentRuleRefusal Reason { get; set; }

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
