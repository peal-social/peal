using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The post cannot be boosted there. `notPublished`: it is not published on that channel, or the channel was disconnected since. `platform`: Peal boosts posts on Facebook Pages and Instagram only. `connection`: the Instagram account was connected through Instagram Login, which cannot run ads: connect it through its Facebook Page.
/// </summary>
[Serializable]
public record PostNotPromotableEncoded : IJsonOnDeserialized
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
    /// `notPublished`: the post is not published on that channel, or the channel was disconnected since. `platform`: Peal boosts posts on Facebook Pages and Instagram only. `connection`: the Instagram account was connected through Instagram Login, which cannot run ads.
    /// </summary>
    [JsonPropertyName("reason")]
    public required PostNotPromotableEncodedReason Reason { get; set; }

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
