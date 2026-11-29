using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Each meter's allowances and ceiling.
/// </summary>
[Serializable]
public record RateCardMeters : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The terms of the writing assistant's images.
    /// </summary>
    [JsonPropertyName("assistantImages")]
    public required MeterTerms AssistantImages { get; set; }

    /// <summary>
    /// The terms of the writing assistant's requests.
    /// </summary>
    [JsonPropertyName("assistantRequests")]
    public required MeterTerms AssistantRequests { get; set; }

    /// <summary>
    /// The terms of managed ads.
    /// </summary>
    [JsonPropertyName("managedAds")]
    public required MeterTerms ManagedAds { get; set; }

    /// <summary>
    /// The terms of inbox messages sent.
    /// </summary>
    [JsonPropertyName("outboundMessages")]
    public required MeterTerms OutboundMessages { get; set; }

    /// <summary>
    /// The terms of X's API calls.
    /// </summary>
    [JsonPropertyName("xApi")]
    public required MeterTerms XApi { get; set; }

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
