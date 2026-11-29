using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record UploadTargetMultipart : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Until when the parts' requests can start, in UTC (ISO 8601): six hours after the upload was created.
    /// </summary>
    [JsonPropertyName("expiresAt")]
    public required DateTime ExpiresAt { get; set; }

    /// <summary>
    /// The size of each part but the last, in bytes. The last part holds what is left.
    /// </summary>
    [JsonPropertyName("partSize")]
    public required int PartSize { get; set; }

    /// <summary>
    /// Every part of the file, in order, each with its request.
    /// </summary>
    [JsonPropertyName("parts")]
    public IEnumerable<UploadPart> Parts { get; set; } = new List<UploadPart>();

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
