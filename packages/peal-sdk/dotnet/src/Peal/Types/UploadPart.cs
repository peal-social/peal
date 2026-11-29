using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One part of a file uploaded in parts, with its exact size.
/// </summary>
[Serializable]
public record UploadPart : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The part's exact size, in bytes.
    /// </summary>
    [JsonPropertyName("byteSize")]
    public required long ByteSize { get; set; }

    /// <summary>
    /// The part's number, from 1. Part n holds the file's bytes from `(n - 1) × partSize`.
    /// </summary>
    [JsonPropertyName("partNumber")]
    public required int PartNumber { get; set; }

    /// <summary>
    /// The request that sends this part.
    /// </summary>
    [JsonPropertyName("request")]
    public required SignedRequest Request { get; set; }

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
