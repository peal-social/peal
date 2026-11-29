using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The slide video cannot be composed as asked: a slide's image is not a ready image of the workspace's library (`imageNotFound`) or not a JPEG or a PNG (`imageNotSupported`), the voice-over is not a ready audio file whose length is known (`voiceoverNotFound`), the slides would last longer than a slide video may (`tooLong`), or, fitted to the voice-over, each slide would last more (`voiceoverTooLong`) or less (`voiceoverTooShort`) than a slide may. For an edit: it is not a Shotstack Edit Peal sends (`editInvalid`), a library file it names is not a ready file of the workspace (`mediaNotFound`) or not of a kind its asset takes (`mediaNotSupported`), it lasts too long (`editTooLong`), it has too many tracks or clips (`editTooLarge`), or it asks for an output Peal does not render (`outputNotSupported`). Nothing was asked or counted.
/// </summary>
[Serializable]
public record SlideshowRequestRejectedEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `SlideshowRequestRejected`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required SlideshowRequestRejectedEncodedTag Tag { get; set; }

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
    /// Why it cannot be composed.
    /// </summary>
    [JsonPropertyName("reason")]
    public required SlideshowRejection Reason { get; set; }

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
