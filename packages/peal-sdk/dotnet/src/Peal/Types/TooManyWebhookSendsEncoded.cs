using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The workspace's members sent `allowed` test events and deliveries again within an hour, the most it may, or the call would send more than are left (a call to send many again is taken whole or not at all): nothing was sent. Try again in `retryAfterSeconds` seconds.
/// </summary>
[Serializable]
public record TooManyWebhookSendsEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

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
    /// How many a workspace may send by hand in an hour, of the kind asked for: test events and single deliveries sent again, or deliveries sent again many at a time.
    /// </summary>
    [JsonPropertyName("allowed")]
    public required int Allowed { get; set; }

    /// <summary>
    /// How many seconds until the hour ends, as the `Retry-After` header says.
    /// </summary>
    [JsonPropertyName("retryAfterSeconds")]
    public required int RetryAfterSeconds { get; set; }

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
