using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// This credential sent more than `limit` requests in `windowSeconds` seconds: nothing was done. Wait `retryAfterSeconds` seconds, as the `Retry-After` header says, then send the request again. Every answer to a key or a token carries the `RateLimit-Policy` and `RateLimit` headers, which say how many requests are left. `policy` says which limit applied: on a server that bills, a billing account without a payment method sends fewer (`free`), and `withPaymentMethod` is what a payment method gives.
/// </summary>
[Serializable]
public record TooManyRequestsEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `TooManyRequests`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required TooManyRequestsEncodedTag Tag { get; set; }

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
    /// How many requests the credential may send in a window.
    /// </summary>
    [JsonPropertyName("limit")]
    public required int Limit { get; set; }

    /// <summary>
    /// The policy that set `limit`, as `RateLimit-Policy` names it: `default`, the server's setting; `free`, a billing account without a payment method, on a server that bills; `override`, a limit Peal set for the workspace on request. Absent from older servers.
    /// </summary>
    [JsonPropertyName("policy")]
    public TooManyRequestsEncodedPolicy? Policy { get; set; }

    /// <summary>
    /// How many seconds until the window ends, as the `Retry-After` header says.
    /// </summary>
    [JsonPropertyName("retryAfterSeconds")]
    public required int RetryAfterSeconds { get; set; }

    /// <summary>
    /// How long a window lasts, in seconds.
    /// </summary>
    [JsonPropertyName("windowSeconds")]
    public required int WindowSeconds { get; set; }

    /// <summary>
    /// On the `free` policy, the limit the credential gets once the billing account has a payment method.
    /// </summary>
    [JsonPropertyName("withPaymentMethod")]
    public int? WithPaymentMethod { get; set; }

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
