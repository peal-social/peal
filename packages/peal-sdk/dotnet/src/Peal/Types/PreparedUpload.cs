using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The pending media, and how to send its file.
/// </summary>
[Serializable]
public record PreparedUpload : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The new media, `pending` until its upload is completed.
    /// </summary>
    [JsonPropertyName("media")]
    public required Media Media { get; set; }

    /// <summary>
    /// How to send the file, and until when.
    /// </summary>
    [JsonPropertyName("upload")]
    public required UploadTarget Upload { get; set; }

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
