using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The provider chosen for videos does not make this aspect (`aspectNotOffered`), does not take this length or takes none (`durationNotOffered`), or takes no first frame (`imageNotOffered`); or `imageMediaId` names no ready image of the workspace's library (`imageNotFound`). What each provider takes is `peal-contract/ai-providers`' `video`. Nothing was asked or counted.
/// </summary>
[Serializable]
public record VideoRequestRejectedEncoded : IJsonOnDeserialized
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
    /// `aspectNotOffered`: the provider does not make this aspect. `durationNotOffered`: it does not take this length, or takes none. `imageNotOffered`: it takes no first frame. `imageNotFound`: `imageMediaId` names no ready image of the workspace's library.
    /// </summary>
    [JsonPropertyName("reason")]
    public required VideoRequestRejectedEncodedReason Reason { get; set; }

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
