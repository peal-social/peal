using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Posts or articles that are scheduled or publishing show the media, so it may not be deleted: `postIds` lists the posts, `articleIds` the articles. Take them back to draft, remove the media and schedule them again, or wait until they have gone out.
/// </summary>
[Serializable]
public record MediaInUseEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `MediaInUse`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required MediaInUseEncodedTag Tag { get; set; }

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
    /// The ids of the posts scheduled or publishing that show the media.
    /// </summary>
    [JsonPropertyName("postIds")]
    public IEnumerable<string> PostIds { get; set; } = new List<string>();

    /// <summary>
    /// The ids of the articles scheduled or publishing that show the media.
    /// </summary>
    [JsonPropertyName("articleIds")]
    public IEnumerable<string> ArticleIds { get; set; } = new List<string>();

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
