using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The channel cannot do this: its platform does not offer it to the account (`unsupported`), or the account must be connected again to allow it (`reconnect`). Nothing was asked of the platform. A direct message past the time its platform takes an answer is `unsupported` with `reason` `windowClosed` and `closedAt`, when the window shut.
/// </summary>
[Serializable]
public record InboxActionUnavailableEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `InboxActionUnavailable`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required InboxActionUnavailableEncodedTag Tag { get; set; }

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
    /// The action asked: `read`, `reply`, `withdraw`, `like`, `hide`, `delete` or `privateReply`; `read` or `send` for a direct message.
    /// </summary>
    [JsonPropertyName("ability")]
    public required string Ability { get; set; }

    /// <summary>
    /// When the platform's answer window shut, in UTC (ISO 8601); present only with `reason` `windowClosed`.
    /// </summary>
    [JsonPropertyName("closedAt")]
    public DateTime? ClosedAt { get; set; }

    /// <summary>
    /// Why, when `standing` does not say it all: `windowClosed` for a direct message past the time the platform takes an answer (24 hours after the person's last message on Messenger and Instagram).
    /// </summary>
    [JsonPropertyName("reason")]
    public InboxActionUnavailableReason? Reason { get; set; }

    /// <summary>
    /// `unsupported`: the platform does not offer the action to the account. `reconnect`: the account must be connected again to allow it.
    /// </summary>
    [JsonPropertyName("standing")]
    public required InboxActionUnavailableEncodedStanding Standing { get; set; }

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
