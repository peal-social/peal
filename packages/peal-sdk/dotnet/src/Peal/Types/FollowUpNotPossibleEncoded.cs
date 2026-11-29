using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The rule cannot act, for `reason`: it asks for neither a comment nor a repost (`noAction`), its comment is empty (`emptyComment`), its post was cancelled (`postCancelled`) or goes to no channel (`noChannel`), another rule already follows up all it asks on the post (`alreadyFollowedUp`: stop that one first), nothing of the post is left to publish and no channel it went out on can still be followed up: its seven days passed, it failed, or no channel there carries the rule (`windowPassed`), or (`channels`) no channel can carry what it asks, or its comment is longer than a channel that could carry it takes: `channels` says, for each channel and kind, why not. Nothing was started or changed.
/// </summary>
[Serializable]
public record FollowUpNotPossibleEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `FollowUpNotPossible`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required FollowUpNotPossibleEncodedTag Tag { get; set; }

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
    /// For each channel of the post, whether it can carry each kind of follow-up the rule asks, and why not.
    /// </summary>
    [JsonPropertyName("channels")]
    public IEnumerable<ChannelFollowUps> Channels { get; set; } = new List<ChannelFollowUps>();

    /// <summary>
    /// Why the rule cannot act.
    /// </summary>
    [JsonPropertyName("reason")]
    public required FollowUpRefusal Reason { get; set; }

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
