using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The post cannot be changed on that channel now. `reason` says why: `notPublished` (not live there), `alreadyRemoved`, `noPlatformId` (Peal has no id for it, as for a post confirmed by hand), `notSupported` (the platform's capabilities say why), `changeInProgress`, `channelUnavailable` (disconnected, turned off or to reconnect), `boostRunning` (stop the boost first) or `approvalRequired` (your posts need an approval: an approver makes the edit).
/// </summary>
[Serializable]
public record LivePostNotChangeableEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `LivePostNotChangeable`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required LivePostNotChangeableEncodedTag Tag { get; set; }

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
    /// Why the post cannot be changed on that channel now.
    /// </summary>
    [JsonPropertyName("reason")]
    public required LivePostRefusal Reason { get; set; }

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
