using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A request the client sends straight to the media store, with the file's bytes as its body. Send the headers exactly as given: the store checks them.
/// </summary>
[Serializable]
public record SignedRequest : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The headers to send, by name. Send them exactly as given: the store checks them.
    /// </summary>
    [JsonPropertyName("headers")]
    public Dictionary<string, string> Headers { get; set; } = new Dictionary<string, string>();

    /// <summary>
    /// The HTTP method, always `PUT`.
    /// </summary>
    [JsonPropertyName("method")]
    public required SignedRequestMethod Method { get; set; }

    /// <summary>
    /// The signed address to send the bytes to. Keep it out of logs: anyone who holds it can upload.
    /// </summary>
    [JsonPropertyName("url")]
    public required string Url { get; set; }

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
